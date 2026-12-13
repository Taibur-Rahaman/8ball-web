# CP675 - Google Cloud deployment and MCP readiness audit

**Status: READ-ONLY AUDIT AND PLANNING. Nothing was deployed, created, logged into, connected to or changed.**

Scope of this checkpoint: repository inspection, plus a few lookups of current public Google Cloud and OpenAI documentation. No Google Cloud login or resource, no database connection, no migration, no MCP server, no real-money activity, no edit to application code or configuration. The local `.env` was not opened; environment variable **names** only were read.

Labels: **FACT** (read in the repository), **EXTERNAL** (from public documentation, sources at the end, may change), **INFERENCE** (my reasoning, not tested), **UNKNOWN** (needs owner input), **UNVERIFIED** (must be checked before relying on it). Local configuration is never treated as production.

---

## 1. Executive summary

- The project already has a **documented, single-origin, reverse-proxy deployment model** (`DEPLOYMENT.md`, `deploy/nginx.conf.example`) and a production entry point, health endpoints, a graceful-shutdown drain, an explicit migration runner, and a pre-deploy preflight script. It has **no Dockerfile or cloud deployment configuration** (FACT). Containerizing it is straightforward, but several runtime assumptions collide with Cloud Run's model.
- **Main blocker (FACT + EXTERNAL): the server keeps live match state in process memory** (`poolGames`, `paidGameSessions`, `matchTurnStamps`, Socket.IO rooms, per-instance rate-limit store, disconnect-grace timers, in-process `setInterval` sweeps). There is no Socket.IO adapter and no shared store. This design is **single-instance**: it cannot be scaled horizontally without redesign. Cloud Run's autoscaling and rolling revisions therefore need to be constrained (for example one instance at a time) or the state externalized.
- **Second blocker (EXTERNAL, UNVERIFIED against this app): Cloud Run gives a fixed ~10 second window between SIGTERM and SIGKILL.** `DEPLOYMENT.md` requires the orchestrator grace to exceed `SHUTDOWN_DRAIN_MS` (documented default 10 s) so in-flight settlements finish. On Cloud Run the documented grace equals the default drain, and a custom grace period is described as private preview. In-flight paid settlements could be cut off.
- **Frontend hosting is constrained by the cookie design (FACT):** auth cookies are `SameSite=Strict` and the docs require the API to share the page's site. A split `*.web.app` / `*.run.app` setup would be cross-site and break login. A **custom domain you own** is a prerequisite.
- **Cloud SQL** is a good fit; connection use is small if instances are capped (pool size is not set in code, so library defaults apply).
- **MCP:** a separate, read-only MCP server is feasible and should be built as its own service with its own least-privilege database role. Writes stay disabled. ChatGPT remote MCP availability depends on the plan; **your plan is UNKNOWN to me** and must be stated by you (it is not a secret).
- **Not ready to deploy.** Section 9 lists the missing information. The recommended next checkpoint is a decisions-and-design checkpoint (section 12), not infrastructure creation.

---

## 2. Current architecture (FACT, from the repository)

### 2.1 Frontend
- Vite single-page app: `npm run build` produces `dist/`; entry `index.html` -> `src/game3d/main3d.js` (Three.js, Rapier WASM, PixiJS, socket.io-client). `vite.config.js` is nearly empty (default base path and output dir); it already splits vendor chunks (Rapier is about 2.8 MB of the original bundle).
- The Node server **does not serve `dist/`** (`DEPLOYMENT.md`, "Why the Node server does not serve dist"); a proxy or static host must.
- `VITE_API_ORIGIN` is a **build-time** value and must be **unset** for the documented same-origin topology; set it only if the API moves to its own domain (then read the `COOKIE_SAMESITE` note in `.env.example`).
- Client Socket.IO transports are `["polling", "websocket"]` (starts on polling, upgrades).

### 2.2 Backend
- `npm start` -> `node server/start-production.js` (arms `NODE_ENV=production`, refuses a `.env` that declares a different one, self-checks, then dynamically imports `server/server.js`). `npm run server` -> `start-development.js` (dev only).
- **PORT:** `resolvePort(process.env, explicit)`: explicit argument, then `PORT`, then 3000; a malformed `PORT` throws. **Listen host:** production binds all interfaces; non-production binds 127.0.0.1 unless `DEV_LISTEN_HOST` says otherwise. Cloud Run's injected `PORT` would be honored with no code change (INFERENCE, to confirm in a test).
- Express with CORS (`ALLOWED_ORIGINS`, explicit origins, credentials allowed), `trust proxy` from `TRUST_PROXY`, HTTPS enforcement dependent on `X-Forwarded-Proto`.
- Socket.IO `new Server(server, { cors: { origin: corsOriginCheck, methods: ["GET","POST"], credentials: true } })`: default transports (polling plus WebSocket), **default in-memory adapter**, no connection-state recovery configured.
- Provider code exists for NOWPayments deposits; the **deposit rail is disabled** and **withdrawals are refused in production** by constants (`DEPOSIT_RAIL_IMPLEMENTED = false`, `WITHDRAWAL_SEND_IMPLEMENTED`). A payment-event ingestion route (`server/routes/payments.routes.js`, a POST handler; `PAYMENT_WEBHOOK_SECRET` is referenced by the payment configuration) exists in code; its exact public exposure and behaviour while the rail is off were **not audited** in CP675 (UNVERIFIED).
- Dependencies: express, socket.io, pg, jsonwebtoken, bcryptjs, cors, dotenv. Node version is not pinned (`engines` absent).

### 2.3 Database
- PostgreSQL via `pg` `Pool` built from `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL` only (`server/config/database.js`). **No pool max, idle timeout, connection timeout or keepalive is set**; library defaults apply (values not verified here). `DB_SSL` is strictly validated (unknown value fails boot).
- Migrations: `database/migrations/000..035` (note: **no `009`**; whether that gap is intentional is UNVERIFIED), run by `npm run migrate` (`database/migrate.js`), recorded in `schema_migrations`, re-runnable. `DEPLOYMENT.md` says migrations are a separate explicit step, never at boot.
- Backup scripts (`scripts/backup-database.mjs`, `restore-database.mjs`) use `pg_dump`/`pg_restore` child processes; `BackupJob`/`BackupScheduler` exist in `server/operations` (a `BACKUP_SCHEDULE_CONFIGURED` constant governs scheduling; not verified as active).

### 2.4 Filesystem
- No user file uploads (`profile.routes.js`: avatars are identifiers, "no upload, no URL"). Filesystem use is limited to loading `.env` (`loadEnvFile.js`), the backup tooling, and operations records. **No persistent local disk dependency found for gameplay** (FACT for the files grepped; a complete audit of every `fs` use outside tests was not exhaustive).

### 2.5 Background work (in-process, per instance)
- Stale-match reaper and playing-abandonment sweep: `setInterval` timers in `server/server.js` (`unref`'d), stopped first on shutdown. Disconnect-grace timers (`PlayerDisconnectGrace`), rate-limit prune timer, optional backup scheduler. **No external scheduler or worker process.**
- The **deposit incident sweep is not wired** to any timer, route or alert.
- Restart recovery for matches relies on the database (abandonment service documents that a server restart is not a forfeit and uses a grace period); live in-memory game state is lost on restart (INFERENCE from the Maps; the recovery behaviour was not exercised here).

### 2.6 Auth
- JWT access token (`ACCESS_TOKEN_SECRET`, TTL default 15 m) and refresh token (`REFRESH_TOKEN_SECRET`, TTL default 30 days), bcrypt, refresh tokens recorded with the client IP, auth rate limiter keyed on `req.ip` (**in-memory, per instance**). Cookie policy in `server/config/cookies.js`: `Secure` via `COOKIE_SECURE`, `SameSite` default Strict, `COOKIE_SAMESITE` override for a future cross-origin split. Socket handshake carries a bearer token.

### 2.7 Environment variable names (values not read)
`ACCESS_TOKEN_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_SECRET`, `REFRESH_TOKEN_TTL_DAYS`, `ALLOWED_ORIGINS`, `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`, `BCRYPT_ROUNDS`, `COOKIE_SAMESITE`, `COOKIE_SECURE`, `DB_HOST`, `DB_NAME`, `DB_PASSWORD`, `DB_PORT`, `DB_SSL`, `DB_USER`, `DEV_LISTEN_HOST`, `PAYMENT_WEBHOOK_SECRET`, `PORT`, `RATE_LIMIT_DISABLED`, `SHUTDOWN_DRAIN_MS`, `TRUST_PROXY`, `VITE_API_ORIGIN` (build time), plus provider/dev flags in code (`DEPOSIT_PROVIDER`, `DEPOSIT_NETWORK`, `DEV_FUNDING`, `DEV_FUNDING_AMOUNT`, `POOL_DISCONNECT_GRACE_MS`, `POOL_TURN_TIMEOUT_MS`, `POOL_SERVER_NO_AUTOSTART`) and `CENSUS_DB_*` in `.env.example`. **Secrets by nature:** `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, `DB_PASSWORD`, `PAYMENT_WEBHOOK_SECRET`, `CENSUS_DB_PASSWORD`. Note: `.env.example` lists `ACCESS_TOKEN_SECRET`/`REFRESH_TOKEN_SECRET` while `scripts/preflight-production.mjs` comments mention `JWT_SECRET`; the preflight's required-variable list should be checked against the config (UNVERIFIED).

### 2.8 Health, logging, shutdown
- `GET /healthz` (liveness, no DB) and `GET /readyz` (readiness, `SELECT 1`); both return 503 as soon as SIGTERM arrives. `DEPLOYMENT.md` says liveness must not depend on the database.
- Logging is `console.*` to stdout/stderr (FACT by usage; structured JSON logging with severity is UNVERIFIED). Cloud Logging would capture it as text lines (INFERENCE).
- SIGTERM/SIGINT: sweeps stop, listener stops, in-flight settlements awaited up to `SHUTDOWN_DRAIN_MS`, sockets closed, then the pool ends. Repeated signals join the same shutdown.

### 2.9 Existing deployment configuration
- `deploy/nginx.conf.example` (reference proxy: `X-Forwarded-Proto`, `X-Forwarded-For`, WebSocket upgrade headers on `/socket.io/`, 7-day read timeout) and `DEPLOYMENT.md`. **No Dockerfile, no `.dockerignore`, no CI workflow, no Cloud Build/Run configuration** (FACT: tracked-file search). `DEPLOYMENT.md` and several other files currently have uncommitted modifications.

---

## 3. Proposed Google Cloud architecture (PROPOSED - NOT APPROVED)

```
Browser --HTTPS--> [Global external Application Load Balancer + managed cert, your domain]
                        |  /            -> static frontend (Cloud Storage backend bucket, or a small static Cloud Run service)
                        |  /api/*       -> Cloud Run service "api" (Node, max 1 instance initially)
                        |  /socket.io/* -> same Cloud Run service (WebSocket, long timeout)
Cloud Run "api" --Cloud SQL connector / unix socket--> Cloud SQL for PostgreSQL (private IP preferred)
Secret Manager -> env vars on the Cloud Run revision (secrets never in the image)
Artifact Registry -> container image (built by Cloud Build or CI)
Cloud Logging / Cloud Monitoring -> stdout logs, uptime check on /readyz, alerting
```

Why a load balancer: it keeps the **single origin** the app was designed for (SameSite=Strict cookies, no CORS, no `VITE_API_ORIGIN`) while routing static and dynamic paths. Alternative (needs `VITE_API_ORIGIN` at build, CORS entries in `ALLOWED_ORIGINS`, and a review of `COOKIE_SAMESITE`): static site at `app.<domain>` (for example Firebase Hosting, no rewrite) and API at `api.<domain>`. Same registrable domain keeps the cookies same-site, but this is a design change to confirm, not a drop-in.

**Firebase Hosting rewrites to Cloud Run are a poor fit for the WebSocket path:** Firebase documents a 60-second request timeout for Hosting-to-Cloud Run requests; whether an upgraded WebSocket survives is UNVERIFIED (EXTERNAL). Do not route `/socket.io` through a Hosting rewrite without a test.

Component notes
| Component | Fit | Notes |
|---|---|---|
| Cloud Run (backend) | Possible with constraints | WebSockets supported; request timeout applies to each WebSocket (default 5 min, max 60 min), so clients must reconnect; session affinity is best-effort (EXTERNAL) |
| Frontend hosting | Needs a decision | Static `dist/`; hosted behind the LB or on a same-site subdomain |
| Cloud SQL PostgreSQL | Good fit | Connect via Cloud SQL connector or unix socket; each Cloud Run instance can hold up to 100 connections to a database (EXTERNAL); keep pools small |
| Secret Manager | Good fit | Mount as environment variables; rotation plan needed |
| Artifact Registry | Good fit | Needs a Dockerfile (does not exist) |
| Cloud Logging/Monitoring | Works with console output | Structured JSON would improve severity and search (code change, optional) |

---

## 4. Current deployment readiness assessment

| Area | Assessment | Basis |
|---|---|---|
| Container image | Not ready | No Dockerfile, no Node version pin |
| Start command and PORT | Ready (to confirm) | `npm start`; `PORT` honored; all-interface bind in production |
| Health checks | Ready | `/healthz`, `/readyz` map to startup/liveness and readiness probes |
| Graceful shutdown | **At risk on Cloud Run** | ~10 s SIGTERM window vs `SHUTDOWN_DRAIN_MS` default 10 s; paid settlements |
| Horizontal scaling | **Not supported** | In-memory match state, rooms, rate limits, sweeps |
| WebSocket behaviour | Works with constraints | Needs long request timeout and client reconnect handling; polling fallback needs affinity |
| Background timers | At risk | Request-based CPU billing throttles idle instances; needs min instance 1 and instance-based CPU allocation (EXTERNAL) |
| Database connectivity | Likely fine | `DB_HOST` as a socket path or connector proxy; `DB_SSL` semantics need a test |
| Migrations | Ready as a process | Explicit runner; must run as a separate gated step (Cloud Run job or CI), never at boot |
| Secrets | Ready | All secrets are environment variables; none read from the repo |
| Logging | Partially ready | Plain console output |
| Same-origin cookies | Constrains hosting | Custom domain required |
| Payments | Deliberately disabled | Deposit rail off, withdrawals refused; staging must keep these gates |
| Overall | **NOT READY** | Blockers in section 9 |

---

## 5. Required code and configuration changes (candidates, none made)

1. **Dockerfile and `.dockerignore`** (pin Node version; production install; `npm start`; run as non-root; exclude `.env`, `test-results*`, logs, backups).
2. **Shutdown fit for ~10 s:** decide `SHUTDOWN_DRAIN_MS` and how in-flight settlements behave when the window is shorter than a settlement (code review of `settlePaidMatch` drain; possibly lower the drain below the window and make settlement resumable). Needs a design checkpoint.
3. **Single-instance enforcement or state externalization:** with Cloud Run, set max instances to 1 (and handle revision overlap during deploys), or later add a Socket.IO adapter plus shared match state (large change, not proposed here).
4. **Logging:** optional structured JSON with severity.
5. **Pool settings:** explicit `max`, idle and connection timeouts, keepalive, set from the Cloud SQL connection budget (D10 facts needed).
6. **Preflight:** add Cloud Run specifics (it is deliberately not wired into boot; run it as a pre-deploy gate).
7. **CI/CD:** a pipeline that builds the frontend, builds the image, runs the existing test suites, runs migrations as a gated job, and deploys with rollback.
8. **Frontend delivery:** build and publish `dist/` to the chosen static host, with cache headers.
9. **Trust proxy:** set `TRUST_PROXY` to the true number of hops (Cloud Run front end, plus the load balancer if used); wrong values break `req.ip` and rate limiting.

---

## 6. Infrastructure requirements and costs to investigate (no prices asserted)

Investigate, for staging and production separately: Cloud Run (min instances of 1, instance-based CPU allocation for background timers, vCPU/memory sizing, request timeout up to 60 min, networking egress); Cloud SQL edition, machine tier, storage, **high availability**, automated backups and point-in-time recovery, retention and cross-region copies, private IP connectivity; the global external load balancer (forwarding rules, data processing, managed certificate); Artifact Registry storage and vulnerability scanning; Secret Manager versions and access operations; Cloud Logging ingestion/retention and Monitoring (uptime checks, alert policies); Cloud Build minutes; egress; domain registration/DNS. Use the Google Cloud pricing calculator once concurrency and sizing are known.

### Database connection and pooling risks
- Each Cloud Run instance can open up to 100 connections to a Cloud SQL database; total = pool size x instances (EXTERNAL). With one instance and a small pool this is low risk; any scale-out multiplies it and can exhaust `max_connections`.
- Pool max and timeouts are unset in code (defaults apply); a Cloud SQL maintenance restart or failover drops connections and the `pool.on("error")` handler only logs.
- Cloud SQL offers a managed connection pooler (EXTERNAL); if used, its pool mode matters for the future advisory-lock/lease coordination (see section 8, D10).
- The sweep and migrations must not consume the connection budget needed by gameplay.

### WebSocket reconnection and affinity
- A Cloud Run WebSocket is one HTTP request bounded by the service request timeout; clients must reconnect on close (EXTERNAL). Reconnection loses in-memory per-socket state unless the app restores it from the database (not verified for gameplay).
- Without affinity and with several instances, Socket.IO should use WebSocket-only transport because polling spans multiple requests (EXTERNAL). The client currently starts on polling, so a multi-instance setup needs a client change. Session affinity is best-effort, so it does not substitute for shared state.
- With one instance (proposed), affinity is moot but a **single point of failure** and a **deploy-time overlap** (old and new revisions both live briefly) must be handled so two instances never both run sweeps or accept the same match.

### Deployment and rollback requirements
Immutable image tags; revision-based rollback (traffic shift); **migrations are forward-only and run before new code**, so rollback of code must remain compatible with the migrated schema (backward-compatible migrations, tested restore from backup); a smoke test against `/readyz` and a real login before traffic shift; no deployment during active paid matches without a drain plan.

---

## 7. MCP architecture assessment (PROPOSED - NOT ACTIVATED)

**Principle:** the MCP server is a **separate service** with its own identity, **read-only**, never imported into or sharing credentials with the game server. It must not hold the application database password.

### 7.1 Read-only tool candidates
| Tool | Source | Exposure rule |
|---|---|---|
| Deployment health | Public `/healthz`, `/readyz`, Cloud Run revision status | Status only |
| Application logs | Cloud Logging query via a read-only service account | Server-side redaction of tokens, emails, IPs, wallet/payment identifiers; bounded time window and row count |
| Version/build status | Image tag, revision, commit hash | No environment values |
| Test results | Stored CI summaries | Pass/fail counts, no payload logs |
| Operational metrics | Cloud Monitoring | Aggregates only |
| Deposit incident summaries | Dedicated **read-only database role** limited to summary views | Counts by type/status/age only; **no** user ids, provider ids, external ids, amounts, addresses or raw findings. Today no summary query or operator route is wired for incidents (FACT), so a summary view would be new work. |

### 7.2 Write tools (must remain disabled)
No deposits or withdrawals, no wallet modification, no payment-provider action, no database writes, no migrations, no production deploys, no user account changes. Enforce this **structurally**, not by prompt: no write credentials exist in the MCP service, the database role is `SELECT`-only on specific views, and tools do not accept free-form SQL.

### 7.3 Connections
1. **Claude Code, local:** a local stdio server run under your own cloud credentials (read-only roles), or a remote HTTP server. Local is the safest first step (no public endpoint). (INFERENCE from general MCP practice; confirm against current Claude Code documentation before building.)
2. **ChatGPT, remote:** requires a **publicly reachable HTTPS MCP endpoint**. EXTERNAL: OpenAI states custom MCP servers are available on the Business and Enterprise/Edu plans (full MCP), Pro connects with read/fetch only, write actions require confirmation by default, and admins can disable individual tools; new tools default to disabled. The same sources do not settle Plus or Free. **Your plan is UNKNOWN to me**; please state it. A read-only server needs only read/fetch, but the plan and workspace admin policy decide whether a custom connector can be created at all.
3. **Authentication:** OAuth 2.1 style authorization for the remote endpoint (an identity provider you control, short-lived tokens, per-user allowlist), distinct from the game's JWTs. Never reuse game tokens or database credentials.
4. **Tool-level permissions:** an allowlist of tools, each with a declared read-only annotation; per-tool scopes; separate staging and production servers.
5. **Audit logging:** log caller identity, tool, parameters and result size to an append-only store separate from the application database; never log secret values.
6. **Rate limiting:** per user and per tool, plus a daily budget on log queries.
7. **Prompt-injection and exfiltration protections:** treat all log/incident text as untrusted data (it can contain attacker-controlled strings such as usernames); tools return structured, size-capped, redacted results; no tool can reach the open internet or other tools' secrets; do not let retrieved text trigger further tool calls without confirmation; keep production and staging in different servers so a staging prompt cannot reach production.

---

## 8. Security risks

| Risk | Severity | Note |
|---|---|---|
| Deploy-time or autoscale overlap runs two instances (split matches, duplicate sweeps, rate-limit bypass) | High | In-memory state; mitigate with max instances 1 and a deploy plan |
| In-flight paid settlement cut off by the ~10 s SIGTERM window | High | Requires design review before any paid match on Cloud Run |
| Secrets in images, logs or chat | High | Use Secret Manager; never place `.env` in the image; never paste secrets |
| Cross-site cookie breakage or a loosened SameSite to "make it work" | Medium | Keep same-site; decide topology first |
| `TRUST_PROXY` misconfigured behind Google front ends | Medium | Affects `req.ip`, rate limiting, token records |
| Payment-event route reachable on a public URL while the rail is "disabled" | Medium | Not audited here; verify its authentication and refusal behaviour before any public deployment |
| MCP data exfiltration via logs or incident text | High | Section 7.3 controls |
| MCP database role too broad | High | `SELECT` on summary views only |
| Cloud SQL public IP or broad authorized networks | High | Prefer private IP and connector |
| Migrations run against production without a backup and rollback test | High | Gate in CI; verified backup first |
| Real-money functionality enabled by environment | Critical | Out of scope; gates are constants in code (deposit rail and withdrawals), staging must retain them |

Staging and production **must be separate**: separate Google Cloud projects, Cloud SQL instances, secrets, service accounts, domains, MCP servers and CI environments; staging holds only synthetic data and never real provider keys; no automated promotion without an explicit approval step. Deposit and withdrawal gates remain off in both until a separate payments/compliance checkpoint authorizes otherwise.

---

## 9. Blockers and unknowns (owner input; no passwords or secrets requested)

- Google Cloud project(s), billing account readiness, organization policies, IAM owners.
- Domain and DNS ownership (needed for the single-site cookie design and managed certificates).
- Deployment region(s) and data-residency requirements.
- PostgreSQL hosting choice (Cloud SQL assumed, not decided), edition, HA, backup/PITR policy.
- Production migration strategy (who runs it, when, rollback and backup gate).
- Expected concurrent users and concurrent matches (sizing; whether one instance is enough).
- Socket.IO scaling approach (single instance now, or external state later).
- Sweep cadence and the **deposit incident sweep topology** (CP670 D10 questionnaire: pooler type, instance count, schedulers, connection budget, timeouts, restart/failover behaviour). No lock or lease implementation exists.
- Payment-provider readiness (NOWPayments account, sandbox, webhook endpoint, compliance).
- Security and compliance requirements (jurisdiction, licensing, data retention, audit).
- Your ChatGPT plan and workspace admin policy (for remote MCP), and which Claude Code setup you want first.
- Decision on the SIGTERM-window question (settlement drain vs Cloud Run's ~10 s).
- Confirm `009` migration gap is intentional; confirm preflight required-variable list.

---

## 10. Estimated implementation phases (no durations; each needs your authorization)

0. **Decisions:** answers to section 9; CP670 D10; resolve the shutdown-window design.
1. **Containerization (local only):** Dockerfile, image build and run against a disposable local PostgreSQL; run existing tests.
2. **Staging project foundation:** project, billing, Artifact Registry, Cloud SQL (staging), Secret Manager, service accounts. No production.
3. **Staging deployment:** migrate staging DB, deploy API with max one instance, static frontend, load balancer and domain; smoke tests; WebSocket soak and reconnection test; shutdown/drain test.
4. **Observability:** log format, uptime checks, alert policies, dashboards.
5. **Read-only MCP (staging first):** local stdio for Claude Code, then remote endpoint for ChatGPT if the plan allows; audit log, redaction, rate limits; tool-by-tool review.
6. **Production readiness review:** backups and restore rehearsal, rollback rehearsal, security review, payments/compliance gate review (money gates stay off unless separately authorized).
7. **Production deployment:** separate project, approval-gated.
8. **Later, separate checkpoints:** incident sweep scheduling (requires CP670 decisions and detector redesign per approved D3/D9), horizontal scaling design.

---

## 11. Explicit separation, staging versus production

| | Staging | Production |
|---|---|---|
| Google Cloud project | Dedicated | Dedicated, separate billing alerts |
| Database | Synthetic data only | Real data, backups, PITR |
| Secrets | Different values; no real provider keys | Secret Manager, restricted access |
| Payments | Rail off; no real money | Off until a separate authorization |
| Domain | Staging subdomain | Production domain |
| MCP | Staging server, read-only | Separate server, same read-only limits, stricter allowlist |
| Deploys | Automatic from a branch is acceptable | Manual approval, change record, rollback plan |

---

## 12. Recommended next checkpoint

**CP676 - Cloud deployment decisions and shutdown/scale design (read-only).** Collect the section 9 answers and CP670 D10 answers, decide the frontend/API topology and the scaling stance (single instance first), design how paid settlements behave inside Cloud Run's SIGTERM window, and produce the Dockerfile plan and the staging checklist. Only afterward authorize a local-only containerization checkpoint.

---

## 13. Safety statement

Read-only audit: no repository code, configuration, migration, schema or index changed; no Google Cloud login or resource; no database connection; no MCP server created or activated; no real-money activity; nothing staged or committed. This document is the only file created.

## Sources (public documentation consulted)
- Cloud Run WebSockets: https://docs.cloud.google.com/run/docs/triggering/websockets
- Cloud Run session affinity: https://docs.cloud.google.com/run/docs/configuring/session-affinity
- Cloud Run container runtime contract (SIGTERM, ~10 s): https://docs.cloud.google.com/run/docs/container-contract
- Cloud Run billing settings (CPU allocation): https://docs.cloud.google.com/run/docs/configuring/billing-settings
- Cloud Run request timeout: https://docs.cloud.google.com/run/docs/configuring/request-timeout
- Cloud SQL from Cloud Run: https://docs.cloud.google.com/sql/docs/postgres/connect-run
- Cloud SQL connection management: https://docs.cloud.google.com/sql/docs/postgres/manage-connections
- Cloud SQL managed connection pooling: https://docs.cloud.google.com/sql/docs/postgres/managed-connection-pooling
- Firebase Hosting with Cloud Run (60-second timeout): https://firebase.google.com/docs/hosting/cloud-run
- ChatGPT custom MCP servers: https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt
