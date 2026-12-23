// Step353 batch 4: device-local per-player mute list.
//
// There is still NO server muted-player list (MutedBlockedView
// said so honestly). What the PlayerCard "Mute" action can
// really do today is hide that player's chat messages on THIS
// device: the names live in localStorage, Global/Club chat
// filter them at render, and the Muted tab lists them with
// UNMUTE. Nothing is sent to the server, the muted player is
// not told, and the UI labels it device-only wherever it
// shows. Blocking (server) is the stronger, everywhere option.

export const MUTED_PLAYERS_KEY = "p3d.chat.mutedPlayers";

function defaultStorage() {
    try {
        return typeof localStorage !== "undefined"
            ? localStorage : null;
    } catch {
        return null;
    }
}

const keyOf = (username) =>
    String(username || "").trim().toLowerCase();

/** Pure parse of the stored JSON: [{username, mutedAt}]. */
export function parseMutedPlayers(raw) {
    let list = null;
    try {
        list = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
        return [];
    }
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of list) {
        const username = entry && typeof entry.username === "string"
            ? entry.username.trim() : "";
        if (!username || seen.has(keyOf(username))) continue;
        seen.add(keyOf(username));
        out.push({
            username,
            mutedAt: typeof entry.mutedAt === "string"
                ? entry.mutedAt : null
        });
    }
    return out;
}

export function createMutedPlayersStore(storage = defaultStorage()) {
    const read = () => {
        if (!storage) return [];
        try {
            return parseMutedPlayers(
                storage.getItem(MUTED_PLAYERS_KEY));
        } catch {
            return [];
        }
    };
    const write = (list) => {
        if (!storage) return false;
        try {
            storage.setItem(
                MUTED_PLAYERS_KEY, JSON.stringify(list));
            return true;
        } catch {
            return false;
        }
    };
    return {
        list: read,
        isMuted(username) {
            const wanted = keyOf(username);
            return wanted !== "" &&
                read().some((e) => keyOf(e.username) === wanted);
        },
        /** Returns the new list, or null when storage refused
         *  (the caller must not claim the mute landed). */
        mute(username, nowIso = new Date().toISOString()) {
            const name = String(username || "").trim();
            if (!name) return null;
            const list = read().filter(
                (e) => keyOf(e.username) !== keyOf(name));
            list.unshift({ username: name, mutedAt: nowIso });
            return write(list) ? list : null;
        },
        unmute(username) {
            const list = read().filter(
                (e) => keyOf(e.username) !== keyOf(username));
            return write(list) ? list : null;
        }
    };
}

/** Shared instance for the live surfaces. */
export const mutedPlayers = createMutedPlayersStore();
