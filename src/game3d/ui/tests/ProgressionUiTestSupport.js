// ============================================================
// SHARED DOM STUB FOR THE PROGRESSION UI SUITES
// ============================================================
//
// Node has no DOM. This is a literal element stub - it stores
// listeners, appends children and returns a rect. Nothing about
// the views' logic is mocked: the real ProfileView,
// LeaderboardView and MatchResultView build real nodes against
// it and the real shared ranking modules supply the maths.
//
// Extracted because three suites need the identical stub and
// three copies would drift.
//
// Not a *Test.js file, so the runner does not execute it.

export function makeNode(tag) {

    const el = {
        tagName: String(tag).toUpperCase(),
        className: "",
        textContent: "",
        id: "",
        children: [],
        listeners: {},
        style: {},
        disabled: false,
        type: "",
        parentNode: null,
        get firstChild() { return el.children[0] || null; },
        appendChild(c) {
            if (c && typeof c === "object") {
                c.parentNode = el;
            }
            el.children.push(c);
            return c;
        },
        insertBefore(c, before) {
            const at = el.children.indexOf(before);
            if (c && typeof c === "object") {
                c.parentNode = el;
            }
            el.children.splice(
                at === -1 ? el.children.length : at, 0, c);
            return c;
        },
        append(...c) {
            for (const child of c) {
                if (child && typeof child === "object") {
                    child.parentNode = el;
                }
            }
            el.children.push(...c);
        },
        replaceChildren(...c) {
            for (const child of el.children) {
                if (child && typeof child === "object") {
                    child.parentNode = null;
                }
            }
            el.children = [...c];
            for (const child of c) {
                if (child && typeof child === "object") {
                    child.parentNode = el;
                }
            }
        },
        removeChild(c) {
            const at = el.children.indexOf(c);
            if (at !== -1) {
                el.children.splice(at, 1);
            }
            if (c && typeof c === "object") {
                c.parentNode = null;
            }
            return c;
        },
        remove() {
            if (el.parentNode) {
                el.parentNode.removeChild(el);
            }
        },
        addEventListener(ev, fn) {
            (el.listeners[ev] ||= []).push(fn);
        },
        removeEventListener(ev, fn) {
            el.listeners[ev] =
                (el.listeners[ev] || []).filter((f) => f !== fn);
        },
        listenerCount(ev) {
            return (el.listeners[ev] || []).length;
        },
        click() {
            for (const fn of el.listeners.click || []) {
                fn();
            }
        },
        // Step 241: focus tracking for keyboard-navigation
        // suites (roving tabindex). Purely additive.
        focused: false,
        focus() {
            el.focused = true;
        },
        getBoundingClientRect: () => ({
            left: 0, top: 0, width: 800, height: 600,
            right: 800, bottom: 600
        }),

        // ---- CP215: ATTRIBUTES ----
        //
        // Added because a wallet surface has to prove it is
        // aria-disabled, and an accessibility attribute a test
        // cannot read is an accessibility attribute nobody
        // maintains.
        //
        // Purely additive: `attributes` starts empty and no
        // existing view calls these, so every suite written
        // before CP215 sees exactly the node it saw before.
        attributes: Object.create(null),
        setAttribute(name, value) {
            el.attributes[String(name)] = String(value);
        },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(
                el.attributes, String(name))
                ? el.attributes[String(name)]
                : null;
        },
        hasAttribute(name) {
            return Object.prototype.hasOwnProperty.call(
                el.attributes, String(name));
        },
        removeAttribute(name) {
            delete el.attributes[String(name)];
        }
    };

    return el;

}

export function makeDocument() {

    const byId = new Map();

    return {
        head: makeNode("head"),
        byId,
        createElement(tag) {
            const node = makeNode(tag);

            // ensureStyle() writes .id then appends to head; the
            // lookup must find it so styles inject once.
            const original = node;

            Object.defineProperty(original, "id", {
                get: () => original._id || "",
                set: (v) => {
                    original._id = v;
                    byId.set(v, original);
                }
            });

            return original;
        },
        getElementById(id) {
            return byId.get(id) || null;
        }
    };

}

/** Every node in the tree, depth first. */
export function walk(node, fn) {

    fn(node);

    for (const child of node.children || []) {
        walk(child, fn);
    }

}

/** All text rendered anywhere under `root`. */
export function allText(root) {

    const parts = [];

    walk(root, (n) => {
        if (n.textContent) {
            parts.push(String(n.textContent));
        }
    });

    return parts.join(" | ");

}

/** Every node whose className contains `token`. */
export function findByClass(root, token) {

    const found = [];

    walk(root, (n) => {
        if (n.className && String(n.className).includes(token)) {
            found.push(n);
        }
    });

    return found;

}

/** A resolved profile payload, shaped like the real endpoint. */
export const PROFILE = Object.freeze({
    id: "me-1",
    publicUid: "A3F90C1B",
    username: "PlayerOne",
    avatar: null,
    rating: 1372,
    rank: {
        rating: 1372,
        rank: { id: "gold", name: "GOLD", min: 1200, tone: "#e9c877" },
        next: {
            id: "platinum", name: "PLATINUM", min: 1400,
            tone: "#9fe6d8"
        },
        progress: 0.86,
        pointsToNext: 28,
        bandMin: 1200,
        bandMax: 1400
    },
    xp: 350,
    level: 3,
    progression: {
        xp: 350, level: 3, intoLevel: 50, levelSpan: 300,
        progress: 0.1667, xpToNext: 250
    },
    wins: 18,
    losses: 7,
    matchesPlayed: 25,
    winRate: 72,
    currentStreak: 3,
    bestStreak: 6,
    totalWinningsUnits: 120_000_000,
    highestStakeUnits: 10_000_000,
    createdAt: "2026-01-01T00:00:00.000Z"
});

export const HISTORY = Object.freeze([
    Object.freeze({
        matchId: "m1",
        playedAt: "2026-08-24T10:00:00.000Z",
        opponent: "PlayerTwo",
        opponentId: "op-2",
        won: true,
        entryFeeUnits: 10_000_000,
        potUnits: 20_000_000,
        ratingBefore: 1356,
        ratingAfter: 1372,
        ratingDelta: 16,
        xpAwarded: 132
    }),
    Object.freeze({
        matchId: "m2",
        playedAt: "2026-08-23T10:00:00.000Z",
        opponent: "PlayerThree",
        opponentId: "op-3",
        won: false,
        entryFeeUnits: 5_000_000,
        potUnits: 10_000_000,
        ratingBefore: 1374,
        ratingAfter: 1356,
        ratingDelta: -18,
        xpAwarded: 75
    })
]);

/**
 * A ProfileClient stand-in. Records calls so a suite can assert
 * that a screen refetched rather than rendering a cached value.
 */
export function makeProfileClient(overrides = {}) {

    const client = {
        profileCalls: 0,
        historyCalls: 0,
        leaderboardCalls: 0,
        lastPage: null,

        async getMyProfile() {
            client.profileCalls += 1;
            return overrides.profile !== undefined
                ? overrides.profile
                : { ok: true, profile: PROFILE };
        },

        async getHistory() {
            client.historyCalls += 1;
            return overrides.history !== undefined
                ? overrides.history
                : { ok: true, history: [...HISTORY] };
        },

        async getLeaderboard(page = 1) {
            client.leaderboardCalls += 1;
            client.lastPage = page;
            return overrides.leaderboard !== undefined
                ? overrides.leaderboard
                : { ok: true, page, pageSize: 20, hasMore: false,
                    entries: [] };
        }
    };

    return client;

}
