// ============================================================
// HTTP TEST SERVER TEARDOWN
// ============================================================
//
// Shuts an http.Server down completely, and waits for it.
//
// ---- the bug this exists to stop ----
//
// The security suites start an ephemeral http.Server, drive it
// with fetch(), then finish with:
//
//     server.close();
//     process.exit(0);
//
// Two things are wrong with that. server.close() is
// asynchronous and was not awaited, and Node's fetch (undici)
// holds its sockets open with keep-alive - so close() waits for
// connections that nothing is going to end, and process.exit()
// then tears the loop down while libuv still owns live handles.
//
// POSIX tolerates it. Windows asserts:
//
//     Assertion failed: !(handle->flags & UV_HANDLE_CLOSING),
//     file src\win\async.c, line 94
//
// which aborted DevMoneyEndpointAuthTest AFTER it had printed
// "30 passed, 0 failed" - a suite that passes its assertions and
// still fails its run.
//
// closeAllConnections() is the piece that matters: it drops the
// idle keep-alive sockets so close() can actually complete.
// Added in Node 18.2, so it is probed rather than assumed.
//
// Changes no production file. Test-support only.

/**
 * @param {import("node:http").Server|null|undefined} server
 * @returns {Promise<void>} resolves once the server is really shut
 */
export async function closeServer(server) {

    if (!server || typeof server.close !== "function") {
        return;
    }

    // Drop keep-alive sockets first, or close() never fires.
    if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
    }

    await new Promise((resolve) => {

        let settled = false;

        const done = () => {
            if (!settled) {
                settled = true;
                resolve();
            }
        };

        // A server that was never listening calls back with an
        // ERR_SERVER_NOT_RUNNING error rather than throwing.
        // Either way it is shut, which is all this promises.
        server.close(done);

        // Belt and braces: never let a stuck socket hang a suite.
        const guard = setTimeout(done, 2000);

        if (typeof guard.unref === "function") {
            guard.unref();
        }

    });

}

/**
 * Closes several servers, ignoring nulls.
 *
 * @param {...any} servers
 */
export async function closeServers(...servers) {

    for (const server of servers) {
        await closeServer(server);
    }

}
