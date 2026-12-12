/**
 * ---- CP534X.29: PER-PROCESS NETWORK EVIDENCE (TEST-ONLY PRELOAD) ----
 *
 * Loaded into a CHILD process with `node --import=<this file>` (see
 * networkEvidence.js, withNetworkEvidence). It records, for this process
 * only, every outbound socket connect and every DNS lookup - destination
 * host and port, never anything else - so a suite can prove where a
 * spawned server child actually connected.
 *
 * ---- WHY EVERY EVENT IS WRITTEN AT ONCE ----
 *
 * The children this serves are stopped with SIGKILL (childServer.js
 * stopChild), which runs no exit handler. A probe that wrote on exit -
 * CP534X.28's scratchpad probe - therefore recorded nothing for them.
 * Here each event is appended SYNCHRONOUSLY the moment it happens, so a
 * kill loses nothing that was already observed.
 *
 * ---- WHAT IS RECORDED ----
 *
 *   start    pid, parent pid, role, entry file name - written first,
 *            when this preload loads, before the main module resolves
 *   main     the main entry's file name, when it is resolved - so the
 *            record proves the preload was in place before any of the
 *            child's own code or imports ran
 *   connect  host and port (or `pipe` and a base name), with an id
 *   outcome  that id's "connected" or error CODE, observed by wrapping
 *            the socket's emit - no listener is added, so an
 *            unhandled error still behaves exactly as it would have
 *   lookup   the name passed to dns.lookup
 *   exit     the exit code, on a normal exit only
 *
 * Never recorded: environment values, credentials, payloads, SQL,
 * request bodies or connection strings.
 *
 * ---- FAIL-CLOSED ----
 *
 * The evidence file is opened with "wx" at load. If it cannot be - no
 * directory, or the file already exists - this throws and the child
 * does not start. A later write failure is reported on stderr as
 * NETWORK-EVIDENCE-FAILURE, which the parent checks for. Nothing is ever
 * written to stdout: the parent reads the child's stdout for its
 * "listening" line.
 *
 * ---- NOT COVERED (documented, CP534X.29) ----
 *
 * A grandchild started with an environment that drops NODE_OPTIONS; a
 * non-Node grandchild (e.g. a backup tool); sockets that bypass
 * net.Socket.prototype.connect; datagram (UDP) traffic; lookups through
 * the dns.resolve* family.
 */

import fs from "node:fs";
import net from "node:net";
import dns from "node:dns";
import path from "node:path";
import nodeModule from "node:module";

const DIR = process.env.NETWORK_EVIDENCE_DIR;

if (DIR) {

    const role = String(process.env.NETWORK_EVIDENCE_ROLE || "unnamed").slice(0, 64);
    const fd = fs.openSync(path.join(DIR, `evidence-${process.pid}.jsonl`), "wx");
    let seq = 0;

    const write = (record) => {
        const line = JSON.stringify({ seq: seq++, t: Date.now(),
            pid: process.pid, ...record }) + "\n";
        try {
            fs.writeSync(fd, line);
        } catch (error) {
            try {
                fs.writeSync(2, `\nNETWORK-EVIDENCE-FAILURE pid=${process.pid} ` +
                    `${String((error && error.code) || "write failed")}\n`);
            } catch { /* nowhere left to report */ }
        }
    };

    write({ kind: "start", role, ppid: process.ppid,
        entry: path.basename(String(process.argv[1] || "-e")) });

    let mainSeen = false;
    nodeModule.registerHooks({
        resolve(specifier, context, nextResolve) {
            const result = nextResolve(specifier, context);
            if (!mainSeen && context.parentURL === undefined) {
                mainSeen = true;
                write({ kind: "main",
                    entry: path.basename(String(result.url).split(/[?#]/)[0]) });
            }
            return result;
        }
    });

    const realConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
        const options = Array.isArray(args[0]) ? args[0][0] : args[0];
        const conn = seq;
        if (options && typeof options === "object" && options.path) {
            write({ kind: "connect", conn, pipe: true,
                name: path.basename(String(options.path)) });
        } else {
            const port = options && typeof options === "object" ? options.port : options;
            const host = options && typeof options === "object"
                ? options.host : (typeof args[1] === "string" ? args[1] : undefined);
            write({ kind: "connect", conn,
                host: host === undefined || host === null ? "localhost" : String(host),
                port: port === undefined || port === null ? null : Number(port) });
        }
        if (!this.__networkEvidenceEmit) {
            this.__networkEvidenceEmit = true;
            const realEmit = this.emit;
            this.emit = function (event, ...rest) {
                if (event === "connect") {
                    write({ kind: "outcome", conn, outcome: "connected" });
                } else if (event === "error") {
                    write({ kind: "outcome", conn, outcome: "error",
                        code: String((rest[0] && rest[0].code) || "error") });
                }
                return realEmit.call(this, event, ...rest);
            };
        }
        return realConnect.apply(this, args);
    };

    const realLookup = dns.lookup;
    dns.lookup = function (hostname, ...rest) {
        write({ kind: "lookup", host: String(hostname) });
        return realLookup.call(this, hostname, ...rest);
    };
    const realPromiseLookup = dns.promises.lookup;
    dns.promises.lookup = function (hostname, ...rest) {
        write({ kind: "lookup", host: String(hostname) });
        return realPromiseLookup.call(this, hostname, ...rest);
    };

    process.on("exit", (code) => write({ kind: "exit", code }));

}
