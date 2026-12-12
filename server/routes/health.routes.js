import express from "express";

// CP205. Observe-only, and it never throws.
import {
    noteReadinessFailure
} from "../operations/MetricsCollector.js";

// ============================================================
// HEALTH ENDPOINTS
// ============================================================
//
// For a load balancer, an orchestrator and a deploy script -
// three readers with different questions, so there are two
// endpoints rather than one overloaded route.
//
//   GET /healthz   LIVENESS. "Is this process alive?" Touches
//                  nothing. Answers 200 until the moment a
//                  shutdown begins, then 503.
//
//   GET /readyz    READINESS. "Should this instance receive
//                  traffic?" Additionally checks the database.
//
// ---- WHY LIVENESS MUST NOT TOUCH THE DATABASE ----
// A liveness probe that fails when PostgreSQL blips gets the
// container KILLED and restarted - which does not fix the
// database and does destroy every in-flight settlement the 6L
// drain was built to protect. Liveness therefore answers from
// process state only. Readiness is where a database problem
// belongs: it pulls the instance out of rotation and leaves it
// running.
//
// ---- WHY SHUTDOWN RETURNS 503 BEFORE CLOSING ----
// SIGTERM starts the 6L graceful drain, which keeps serving
// existing requests for up to SHUTDOWN_DRAIN_MS. During that
// window the process is alive and working, but must stop
// RECEIVING new traffic. Reporting 503 immediately lets the load
// balancer deregister this instance while it finishes what it
// already has - which is the entire point of a graceful drain.
//
// ---- WHAT IS DELIBERATELY NOT RETURNED ----
// No version, no commit, no hostname, no database name, no
// uptime, no migration list. These endpoints are unauthenticated
// and, behind a misconfigured proxy, reachable from the
// internet. A health check is a yes/no, not an inventory.

/**
 * @param {object} deps
 * @param {Function} deps.isShuttingDown
 * @param {object} deps.db - the EXISTING pool
 * @returns {import("express").Router}
 */
export function createHealthRouter({ isShuttingDown, db }) {

    const router = express.Router();

    // ---- LIVENESS ----
    router.get("/healthz", (req, res) => {

        if (isShuttingDown()) {

            return res.status(503).json({
                status: "shutting_down"
            });

        }

        return res.status(200).json({ status: "ok" });

    });

    // ---- READINESS ----
    router.get("/readyz", async (req, res) => {

        if (isShuttingDown()) {

            return res.status(503).json({
                status: "shutting_down"
            });

        }

        try {

            // The cheapest possible round trip that proves a
            // connection can actually be acquired and used. Not
            // a table read: a readiness probe that queries a
            // real table couples rotation decisions to that
            // table's health.
            await db.query("SELECT 1");

            return res.status(200).json({
                status: "ok",
                database: "ok"
            });

        } catch (error) {

            // CP205. The ONLY database metric, and it is recorded
            // at the boundary that already exists rather than by
            // wrapping pool.query. Instrumenting every statement
            // would put a counter inside transaction paths that
            // move money; counting the probe that already has a
            // catch block costs nothing and risks nothing.
            //
            // noteReadinessFailure swallows its own errors, so
            // this cannot change the 503 below.
            noteReadinessFailure();

            // The reason is logged, not returned - a `pg` error
            // names hosts, databases and roles.
            console.error(
                "[health] readiness failed:", error.message);

            return res.status(503).json({
                status: "degraded",
                database: "unavailable"
            });

        }

    });

    return router;

}

export default createHealthRouter;
