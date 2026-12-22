// ============================================================
// AUTHCLIENT LOGOUT TEST
// ============================================================
//
// logout() must be the exact inverse of _store(): the same three
// keys, nothing else, no network traffic.
//
// AuthClient is a browser module that reads localStorage at call
// time, so a minimal in-memory Storage stub is enough to exercise
// it for real - the actual production methods run, not a copy of
// them.
//
// Run: node src/network/tests/AuthClientLogoutTest.js

// Installed BEFORE the dynamic import below. AuthClient reads
// localStorage inside its methods rather than at module scope, so
// ordering is not strictly required here - but relying on that
// would be fragile, and this file has no reason to.
class MemoryStorage {

    constructor() {
        this.map = new Map();
    }

    getItem(k) {
        return this.map.has(k) ? this.map.get(k) : null;
    }

    setItem(k, v) {
        this.map.set(k, String(v));
    }

    removeItem(k) {
        this.map.delete(k);
    }

    get size() {
        return this.map.size;
    }

    keys() {
        return [...this.map.keys()].sort();
    }

}

const store = new MemoryStorage();

globalThis.localStorage = store;

// Any HTTP call at all is a failure for this feature.
let fetchCalls = 0;

globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("logout must not make a request");
};

const AuthClient = (
    await import("../AuthClient.js")
).default;

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

/** Populates a session the way a real login would. */
function seedSession() {
    AuthClient._store({
        accessToken: "access-token-value",
        refreshToken: "refresh-token-value",
        user: { id: "550e8400-e29b-41d4-a716-446655440000" }
    });
}

console.log("\nAUTHCLIENT LOGOUT\n");

// ---- INVERTED IN PHASE 6N, NOT WEAKENED ----
//
// This section used to assert that _store wrote THREE keys,
// including the refresh token. That was the contract, and Phase
// 6N deliberately ended it: the refresh token now lives in an
// HttpOnly cookie the browser will not show to JavaScript.
//
// The assertions therefore demand the OPPOSITE, and the new
// version is strictly stronger - it pins the absence of a
// credential rather than its presence.
section("7. the refresh token is NOT stored by the client");

seedSession();

check(
    "7a _store writes the access token and the user id",
    AuthClient.accessToken === "access-token-value" &&
    AuthClient.userId === "550e8400-e29b-41d4-a716-446655440000"
);

check(
    "7b EXACTLY two keys stored - no refresh token",
    store.size === 2,
    store.keys().join(",")
);

check(
    "7c localStorage holds no refreshToken key",
    store.getItem("refreshToken") === null
);

check(
    "7d the refreshToken getter is a tombstone returning null",
    AuthClient.refreshToken === null,
    "HttpOnly cookie; unreachable from JavaScript by design"
);

check(
    "7e a response WITHOUT a refreshToken is still accepted",
    (() => {
        store.map.clear();
        AuthClient._store({
            accessToken: "a", user: { id: "u" }
        });
        return AuthClient.accessToken === "a";
    })(),
    "the server no longer returns one"
);

check(
    "7f a legacy refresh token is purged from localStorage",
    (() => {
        store.setItem("refreshToken", "left-by-an-old-build");
        const removed = AuthClient.purgeLegacyStorage();
        return removed === true &&
            store.getItem("refreshToken") === null;
    })()
);

seedSession();

section("1-4. logout clears the session");

AuthClient.logout();

check(
    "1  accessToken removed",
    store.getItem("accessToken") === null
);

check(
    "2  refreshToken removed",
    store.getItem("refreshToken") === null
);

check(
    "3  userId removed",
    store.getItem("userId") === null
);

check(
    "4a accessToken getter returns null",
    AuthClient.accessToken === null
);

check(
    "4b refreshToken getter returns null",
    AuthClient.refreshToken === null
);

check(
    "4c userId getter returns null",
    AuthClient.userId === null
);

// Persistent login (2026-12-23): the ONE key logout leaves is
// the signedOut marker, so a session cookie that could not be
// revoked server-side cannot resurrect the player on reopen.
check(
    "4d only the signedOut marker remains - no session keys",
    store.size === 1 &&
    store.getItem("signedOut") !== null &&
    AuthClient.signedOut === true,
    store.keys().join(",")
);

section("5. idempotent");

AuthClient.logout();
AuthClient.logout();
AuthClient.logout();

check(
    "5a repeated logout does not throw",
    true
);

check(
    "5b still null after three calls",
    AuthClient.accessToken === null &&
    AuthClient.refreshToken === null &&
    AuthClient.userId === null
);

check(
    "5c storage still holds only the signedOut marker",
    store.size === 1 && store.getItem("signedOut") !== null
);

section("6. no network traffic");

check(
    "6a logout made zero HTTP requests",
    fetchCalls === 0,
    `fetchCalls=${fetchCalls}`
);

section("re-login after logout");

// A logout that left the module in a bad state would show up
// here rather than in any of the assertions above.
seedSession();

check(
    "R1 a fresh session can be established after logout",
    AuthClient.accessToken === "access-token-value" &&
    AuthClient.userId === "550e8400-e29b-41d4-a716-446655440000"
);

AuthClient.logout();

check(
    "R2 and cleared again (marker only, still no network)",
    store.size === 1 &&
    store.getItem("signedOut") !== null &&
    fetchCalls === 0
);

// Step 184: the public username is kept beside the id so chat
// can tell the player's own messages from other players'.
// It is display identity, never a credential, and logout
// removes it with the rest of the session.
section("8. username kept for own-message recognition (Step 184)");

AuthClient._store({
    accessToken: "access-token-value",
    user: {
        id: "550e8400-e29b-41d4-a716-446655440000",
        username: "Alice_9"
    }
});

check(
    "8a _store keeps the username and the getter reads it",
    AuthClient.username === "Alice_9" &&
    store.getItem("username") === "Alice_9"
);

check(
    "8b exactly three keys with a username - still no refresh token",
    store.size === 3 && store.getItem("refreshToken") === null,
    store.keys().join(",")
);

// A response without a username must not leave the previous
// player's name behind for the next session to inherit.
AuthClient._store({
    accessToken: "access-token-value",
    user: { id: "660e8400-e29b-41d4-a716-446655440001" }
});

check(
    "8c a username-less response clears the stale name",
    AuthClient.username === null &&
    store.getItem("username") === null
);

AuthClient._store({
    accessToken: "access-token-value",
    user: {
        id: "550e8400-e29b-41d4-a716-446655440000",
        username: "Alice_9"
    }
});
AuthClient.logout();

check(
    "8d logout removes the username with the session",
    AuthClient.username === null &&
    store.getItem("username") === null &&
    store.size === 1 &&
    store.getItem("signedOut") !== null,
    store.keys().join(",")
);

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
