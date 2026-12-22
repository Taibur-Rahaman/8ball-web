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
// hideBackButton defaults true (the page menu replaces
// BACK TO LOBBY on the WS5 pages); pass false for a page
// whose Back button was visible in the eager build
// (AdminReportsView, Step 253) so the swap changes nothing.
//
// A failed chunk load is not cached: the next entry retries.
// The placeholder stays up meanwhile (the page menu still
// works), which is the same failure shape as any other lazy
// chunk in this app.
//
// Synchronous state calls (Step 255, backlog A11 phase 2):
// LeaderboardView.setBalances and FriendsView._status /
// showChallengeHint are called synchronously from shell paths
// (refreshHud, watch notices, the result screen) whether or
// not the page has ever been opened. Those delegates must
// neither drop the call nor trigger the chunk download by
// themselves (refreshHud runs for every player), so before
// load they queue and replay on load: balances merge per key
// (the shell sends {usdt} and {coins} separately, latest
// value per key wins) and the status line keeps only the
// latest call (_status and showChallengeHint write the same
// line, so whichever came last is what the page shows -
// exactly as eager). A failed load keeps the queue for the
// retry. After load the delegates call through directly.
//
// Step 257 (backlog A11 phase 3) extends the same shape to
// SettingsView: setPreferences merges per key (the shell
// hands the whole resolved object, and a sound toggle hands
// a spread of it - latest value per key wins) and setStatus
// keeps only the latest text (a queued "" clear is a real
// call). Preference persistence runs from boot for every
// player, so neither delegate may trigger the download.
// Replay order is preferences, then status, matching the
// eager page where status survives a preferences render.
//
// Step 259 (backlog A11 phase 4) extends the same shape to
// ProfileView / ShopView / ChallengesBoard: setMoneyRails
// (the boot money-rails read), setTab and openForFriend
// (entry paths that run before the entry refresh) and
// openSection (the cues/rewards home icons) queue
// latest-wins and replay on load, before any entry delegate
// chained on the same ensure(). openSection replays after
// the real element is swapped in and re-shown, so its
// scrollIntoView runs on an element in the document.
// ChallengesBoard.setStatus reuses the Step 257 setStatus
// delegate (same latest-text contract), and both profile
// and shop balances reuse setBalances. None of these
// delegates may trigger the download by themselves:
// refreshHud and the money-rails read run for every player.
//
// Step 261 (backlog A11 phase 5) extends the same shape to
// the five Trust pages: ReportProblemView.setMatchContext
// (history detail's Report door, right before the entry
// refresh) and AddToHomeView.setInstallPrompt (the boot
// install-prompt adoption, for every player) queue
// latest-wins and replay on load, before any entry delegate
// chained on the same ensure() - so the report page's first
// render already carries its match card and the install
// page renders the real browser offer. Neither delegate may
// trigger the download by itself.
//
// Step 263 (backlog A11 phase 6) adds entry delegates for
// the MissingScreens/MissingPages223 door pages, whose
// entry call is not refresh(): BuyAvatarView.showAvatar
// (Shop/history avatar doors), PrivateLoungeView.
// showChallenge (the board's waiting card) and
// PracticeView.show (the practice door) are each called
// immediately before the view is shown, exactly like a
// refresh() entry, so they trigger the load and run on
// the real view when it lands (the swap re-shows the view
// if it is still current). PrivateLoungeView.stop (its
// own Back handler) must never trigger a download: before
// load there is no countdown timer to stop, so it is a
// no-op until the real view exists.
//
// Step 265 (backlog A11 phase 7) extends the same shape to
// the ProtoVenues page. Its two doors call setMode (nav,
// immediately before the view is shown) and selectTier
// (LossCare's lower-venue door, immediately after), so
// those are entry delegates: they queue latest-wins AND
// start the load, and replay inside ensure() before the
// swap, so the first real paint already carries the mode /
// selected tier. setActivity (the venues door's async
// activity read) and setBalance (refreshHud, for every
// player) queue latest-wins and never start the download;
// a queued setBalance(null) is a real call. Replay order
// is mode, tier, activity, balance - each renders, so the
// last render carries every field exactly as eager. The
// header balances reuse the Step 255 setBalances merge.
// ProtoMatchmaking (the searching screen) is NOT lazy: it
// stays eager in ProtoVenues.js, because it appears the
// moment a queue joins with the entry held and its Cancel
// button must never wait on a chunk.

// Step 267 (backlog A11 phase 8) extends the same shape to
// the tournament list + join-confirm dialog. The list is a
// door page (nav refresh() on entry refetches; the one
// non-entry refresh, after a join, is tournament intent
// and replaced an unconditional eager fetch). The dialog
// opens only on a join tap (show() entry delegate, exact
// server row queued by the delegate chain, balance read
// fresh when it lands; no escrow exists before its own
// Confirm). Its Escape handler must never trigger a
// download: before load nothing is open, so handleKeydown
// is a no-op returning false, exactly as the closed eager
// dialog answered. TournamentDetailView / Overlay /
// ResultView / TournamentSession are NOT lazy: the detail
// screen carries PLAY YOUR MATCH, the waiting-room
// countdown and leave, and is navigated to by server
// events (match offered / finished / advance) with
// applyChanged/applyFinished/setPlayerState state that
// must land in order - an instant surface, like
// ProtoMatchmaking. The shared status map moved to
// tournamentStatus.js so the eager detail view does not
// import the lazy list.

// Step 309 (backlog A11, WalletPanel dedicated audit)
// extends the same shape to the wallet page. It refetches
// on every entry (load()), its constructor is pure field
// init (no fetch, timer, listener or socket), and its
// sub-views (Deposit/Withdraw/Limits) are only built
// inside openDeposit/openWithdraw/openLimits, so the
// whole family rides one lazy chunk. The shell's
// synchronous calls queue latest-wins and never start
// the download: setMoneyRails (the boot rails read,
// Step 259 delegate - unknown still renders SOON, only
// the server's literal true arms a rail) and
// setEmailVerified (every session answer, plus the
// verify page's onDone). The two callbacks the shell
// assigns as properties after construction
// (onVerifyEmail, onPreviewTimeCheck) are accessors:
// stored before load, forwarded to the real panel on
// load and on every later assignment; the panel reads
// them at tap/open time, never at construction.
// openDeposit/openLimits are entry delegates: every
// shell path awaits load() first, so the deposit/limits
// body opens after the entry render exactly as eager,
// and before the chunk lands no money button exists at
// all - fail-safe, never bright on a guess. A failed
// chunk keeps every queue for the retry on next entry.

export function createLazyView({ load, viewState = null,
    viewName = null, doc = null,
    hideBackButton = true } = {}) {

    const documentRef = doc ||
        (typeof document !== "undefined" ? document : null);

    const element = documentRef.createElement("div");
    element.className = "p3d-lazy-placeholder";

    let view = null;
    let pending = null;

    // Queued synchronous state, replayed once on load (see
    // the header note). null = nothing queued; a queued
    // _status("") is a real call (it clears the line), so it
    // is stored as an object, never as the bare text.
    let queuedBalances = null;
    let queuedStatus = null;
    let queuedPreferences = null;
    let queuedSettingsStatus = null;
    let queuedMoneyRails = null;
    let queuedTab = null;
    let queuedOpenForFriend = null;
    let queuedOpenSection = null;
    let queuedMatchContext = null;
    let queuedInstallPrompt = null;
    let queuedMode = null;
    let queuedSelectTier = null;
    let queuedActivity = null;
    let queuedBalance = null;
    let queuedEmailVerified = null;
    // Wallet callbacks assigned as properties (Step 309):
    // a key exists only once the shell has assigned it.
    const walletCallbacks = {};

    const ensure = () => {

        if (view) {
            return Promise.resolve(view);
        }

        if (!pending) {

            pending = Promise.resolve()
                .then(load)
                .then((loaded) => {

                    view = loaded;

                    // Replay queued synchronous state before
                    // the real element is swapped in / shown,
                    // and before any entry delegate chained on
                    // this ensure() runs its refresh(), so the
                    // first paint of the real page already
                    // carries the latest balances / status.
                    if (queuedBalances && view &&
                        typeof view.setBalances ===
                            "function") {
                        view.setBalances(
                            { ...queuedBalances });
                    }
                    queuedBalances = null;

                    if (queuedStatus && view &&
                        typeof view[queuedStatus.method] ===
                            "function") {
                        view[queuedStatus.method](
                            ...queuedStatus.args);
                    }
                    queuedStatus = null;

                    if (queuedPreferences && view &&
                        typeof view.setPreferences ===
                            "function") {
                        view.setPreferences(
                            { ...queuedPreferences });
                    }
                    queuedPreferences = null;

                    if (queuedSettingsStatus && view &&
                        typeof view.setStatus ===
                            "function") {
                        view.setStatus(
                            queuedSettingsStatus.text);
                    }
                    queuedSettingsStatus = null;

                    if (queuedMoneyRails && view &&
                        typeof view.setMoneyRails ===
                            "function") {
                        view.setMoneyRails(
                            queuedMoneyRails.rails);
                    }
                    queuedMoneyRails = null;

                    if (queuedTab && view &&
                        typeof view.setTab === "function") {
                        view.setTab(queuedTab.index);
                    }
                    queuedTab = null;

                    if (queuedOpenForFriend && view &&
                        typeof view.openForFriend ===
                            "function") {
                        view.openForFriend(
                            ...queuedOpenForFriend.args);
                    }
                    queuedOpenForFriend = null;

                    if (queuedMatchContext && view &&
                        typeof view.setMatchContext ===
                            "function") {
                        view.setMatchContext(
                            queuedMatchContext.match);
                    }
                    queuedMatchContext = null;

                    if (queuedInstallPrompt && view &&
                        typeof view.setInstallPrompt ===
                            "function") {
                        view.setInstallPrompt(
                            queuedInstallPrompt.prompt);
                    }
                    queuedInstallPrompt = null;

                    // ProtoVenues state (Step 265): mode,
                    // tier, activity, balance - each
                    // renders, so the final render carries
                    // every field. setBalances above only
                    // touches the header pill.
                    if (queuedMode && view &&
                        typeof view.setMode === "function") {
                        view.setMode(queuedMode.size);
                    }
                    queuedMode = null;

                    if (queuedSelectTier && view &&
                        typeof view.selectTier ===
                            "function") {
                        view.selectTier(
                            queuedSelectTier.tierId);
                    }
                    queuedSelectTier = null;

                    if (queuedActivity && view &&
                        typeof view.setActivity ===
                            "function") {
                        view.setActivity(
                            queuedActivity.rows);
                    }
                    queuedActivity = null;

                    if (queuedBalance && view &&
                        typeof view.setBalance ===
                            "function") {
                        view.setBalance(
                            queuedBalance.units);
                    }
                    queuedBalance = null;

                    // Wallet state (Step 309): rails above,
                    // then email-confirmed and the assigned
                    // callbacks, all before the swap and
                    // before any load() chained on this
                    // ensure() renders - so the first paint
                    // already carries the server's rails
                    // word and the CONFIRM EMAIL line (or
                    // its absence) exactly as eager.
                    if (queuedEmailVerified && view &&
                        typeof view.setEmailVerified ===
                            "function") {
                        view.setEmailVerified(
                            queuedEmailVerified.value);
                    }
                    queuedEmailVerified = null;

                    if (view) {
                        for (const key of ["onVerifyEmail",
                            "onPreviewTimeCheck"]) {
                            if (key in walletCallbacks) {
                                view[key] =
                                    walletCallbacks[key];
                            }
                        }
                    }

                    // The page menu replaces BACK TO LOBBY on
                    // these pages (main3d hides it on the eager
                    // pages at boot); a lazy page arrives after
                    // that loop, so hide it here instead.
                    if (hideBackButton && view &&
                        view.backButton &&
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

                    // openSection scrolls a section into
                    // view, so it replays only once the real
                    // element is in the document and shown
                    // (Step 259); every other queued call
                    // above is pure state.
                    if (queuedOpenSection && view &&
                        typeof view.openSection ===
                            "function") {
                        view.openSection(
                            queuedOpenSection.name);
                    }
                    queuedOpenSection = null;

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

        // Synchronous state delegates (Step 255): queue +
        // replay before load, call through after it, and
        // never start the chunk download on their own.
        setBalances(balances = {}) {
            if (view) {
                if (typeof view.setBalances ===
                        "function") {
                    view.setBalances(balances);
                }
            } else {
                queuedBalances = {
                    ...queuedBalances, ...balances
                };
            }
        },
        _status(text, tone = "") {
            if (view) {
                if (typeof view._status === "function") {
                    view._status(text, tone);
                }
            } else {
                queuedStatus = {
                    method: "_status", args: [text, tone]
                };
            }
        },
        showChallengeHint() {
            if (view) {
                if (typeof view.showChallengeHint ===
                        "function") {
                    view.showChallengeHint();
                }
            } else {
                queuedStatus = {
                    method: "showChallengeHint", args: []
                };
            }
        },
        setPreferences(preferences = {}) {
            if (view) {
                if (typeof view.setPreferences ===
                        "function") {
                    view.setPreferences(preferences);
                }
            } else if (preferences &&
                typeof preferences === "object") {
                queuedPreferences = {
                    ...queuedPreferences, ...preferences
                };
            }
        },
        setStatus(text) {
            if (view) {
                if (typeof view.setStatus === "function") {
                    view.setStatus(text);
                }
            } else {
                queuedSettingsStatus = { text };
            }
        },
        setMoneyRails(rails) {
            if (view) {
                if (typeof view.setMoneyRails ===
                        "function") {
                    view.setMoneyRails(rails);
                }
            } else {
                queuedMoneyRails = { rails };
            }
        },
        // Wallet delegates (Step 309): setEmailVerified
        // queues latest-wins and never starts the
        // download (it runs on every session answer);
        // the assigned callbacks are stored and forwarded
        // (see the header note).
        setEmailVerified(value) {
            if (view) {
                if (typeof view.setEmailVerified ===
                        "function") {
                    view.setEmailVerified(value);
                }
            } else {
                queuedEmailVerified = { value };
            }
        },
        get onVerifyEmail() {
            return walletCallbacks.onVerifyEmail || null;
        },
        set onVerifyEmail(fn) {
            walletCallbacks.onVerifyEmail = fn;
            if (view) {
                view.onVerifyEmail = fn;
            }
        },
        get onPreviewTimeCheck() {
            return walletCallbacks.onPreviewTimeCheck ||
                null;
        },
        set onPreviewTimeCheck(fn) {
            walletCallbacks.onPreviewTimeCheck = fn;
            if (view) {
                view.onPreviewTimeCheck = fn;
            }
        },
        setTab(index) {
            if (view) {
                if (typeof view.setTab === "function") {
                    view.setTab(index);
                }
            } else {
                queuedTab = { index };
            }
        },
        openForFriend(username, friendId = null) {
            if (view) {
                if (typeof view.openForFriend ===
                        "function") {
                    view.openForFriend(username, friendId);
                }
            } else {
                queuedOpenForFriend = {
                    args: [username, friendId]
                };
            }
        },
        setMatchContext(match) {
            if (view) {
                if (typeof view.setMatchContext ===
                        "function") {
                    view.setMatchContext(match);
                }
            } else {
                queuedMatchContext = { match };
            }
        },
        setInstallPrompt(prompt) {
            if (view) {
                if (typeof view.setInstallPrompt ===
                        "function") {
                    view.setInstallPrompt(prompt);
                }
            } else {
                queuedInstallPrompt = { prompt };
            }
        },
        // ProtoVenues delegates (Step 265): setMode and
        // selectTier are the page's entry calls, so they
        // queue latest-wins and start the load; setActivity
        // and setBalance only queue (see the header note).
        setMode(size) {
            if (view) {
                if (typeof view.setMode === "function") {
                    view.setMode(size);
                }
            } else {
                queuedMode = { size };
                ensure();
            }
        },
        selectTier(tierId) {
            if (view) {
                if (typeof view.selectTier ===
                        "function") {
                    view.selectTier(tierId);
                }
            } else {
                queuedSelectTier = { tierId };
                ensure();
            }
        },
        setActivity(rows) {
            if (view) {
                if (typeof view.setActivity ===
                        "function") {
                    view.setActivity(rows);
                }
            } else {
                queuedActivity = { rows };
            }
        },
        setBalance(units) {
            if (view) {
                if (typeof view.setBalance ===
                        "function") {
                    view.setBalance(units);
                }
            } else {
                queuedBalance = { units };
            }
        },
        openSection(name) {
            if (view) {
                if (typeof view.openSection ===
                        "function") {
                    view.openSection(name);
                }
            } else {
                queuedOpenSection = { name };
            }
        },

        show: delegate("show"),
        showAvatar: delegate("showAvatar"),
        showChallenge: delegate("showChallenge"),
        stop() {
            if (view && typeof view.stop === "function") {
                view.stop();
            }
        },
        // TournamentJoinDialog Escape (Step 267): before
        // load nothing is open, so this answers false
        // without starting the download, exactly as the
        // closed eager dialog did; after load it calls
        // through and returns the dialog's answer.
        handleKeydown(event) {
            if (view &&
                typeof view.handleKeydown === "function") {
                return view.handleKeydown(event);
            }
            return false;
        },
        load: delegate("load"),
        loadShared: delegate("loadShared"),
        open: delegate("open"),
        // Wallet entry delegates (Step 309): every shell
        // path awaits load() first, so these run on the
        // real panel after its entry render, in call
        // order; no caller uses the return value.
        openDeposit: delegate("openDeposit"),
        openLimits: delegate("openLimits"),
        preload() {
            return ensure();
        },
        get loadedView() {
            return view;
        }
    };

}

export default createLazyView;
