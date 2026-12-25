# Deployment

The intended production topology, the environment it needs, and
the parts that are infrastructure rather than code.

---

## Topology

```
                    Browser
                       |
                       |  HTTPS (443)
                       v
              +------------------+
              |  Reverse proxy   |   nginx / Caddy / ALB
              |  TLS terminates  |
              +------------------+
                 |      |      |
    /            |      |      |  /api/*        /socket.io/*
    v            |      v      |      v
+---------+      |  +-------------------------+
| dist/   |      |  |   Node  (127.0.0.1:3000)|
| static  |      |  |   Express + Socket.IO   |
+---------+      |  +-------------------------+
                 |               |
                 |               v
                 |        +--------------+
                 |        |  PostgreSQL  |
                 |        +--------------+
```

**One origin.** The browser sees a single `https://example.com`.
The proxy serves the built frontend at `/` and forwards `/api`
and `/socket.io` to Node on loopback.

### Why the Node server does not serve `dist/`

Inspected and decided deliberately, not by omission:

- **The cookie policy depends on it.** `SameSite=Strict` is
  correct because the frontend and API share an origin. That is
  the proxy's doing, and it holds whether Node or nginx serves
  the files.
- **The CSP depends on it.** `server/middleware/securityHeaders.js`
  sends `default-src 'none'`, which is safe *only* because this
  origin returns JSON exclusively. Serving HTML and the bundle
  from Node would require loosening it — including
  `'wasm-unsafe-eval'` for Rapier — on the same origin that
  serves the money API.
- **nginx is better at it.** Static files, ranges, caching
  headers, compression and `Cache-Control` immutability for
  hashed assets are what it exists for.
- **Restarts stop mattering.** A deploy or crash of the Node
  process takes down the API for a few seconds; it does not blank
  the page.

If that trade is ever revisited, the CSP and the static-serving
comment in `securityHeaders.js` both have to change with it.

---

## Deploy sequence

Order matters. Migrations run **before** the new code, as their
own step — never automatically at boot, because N instances would
race the same DDL and a half-applied migration would run while
the server was already accepting traffic.

```bash
# 1. build the frontend
npm ci
npm run build                 # -> dist/

# 2. apply migrations, explicitly, once
npm run migrate

# 3. publish dist/ to whatever the proxy serves

# 4. start / restart the API
npm start                     # -> server/start-production.js
```

`npm start` arms `NODE_ENV=production` *before* loading the
server. Never use `npm run server` in production. It runs
`server/start-development.js`, which arms `NODE_ENV=development`
and leaves `/api/wallet/:id/test-credit` live. It refuses to start
over an inherited `NODE_ENV=production`.

Since CP532A the dev money endpoints respond only when `NODE_ENV`
is exactly `development` or `test`, and the test hooks only when
it is `test`. Unset or any other value (`node server/server.js`
started directly, a typo such as `prod`) keeps them closed.
Production protections (secure cookies, HTTPS enforcement) still
require `npm start`.

Do not put `NODE_ENV` in the production `.env`. Since CP534L the
server never applies it from `.env`, and `npm start` refuses to
boot when `.env` declares anything other than `production`
(`npm run server` likewise refuses anything other than
`development`, and `node server/server.js` refuses any value that
differs from the process). Production still binds every interface;
`DEV_LISTEN_HOST` is ignored there. Outside production the server
binds `127.0.0.1` unless `DEV_LISTEN_HOST` is set explicitly.

On boot the server logs its migration status. If it reports
pending migrations, step 2 was missed: the code is running
against an older schema than it expects.

---

## Environment

Required — the server refuses to start without the two secrets.

| Variable | Notes |
|---|---|
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASSWORD` `DB_NAME` | PostgreSQL |
| `ACCESS_TOKEN_SECRET` | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `REFRESH_TOKEN_SECRET` | generate **separately** from the above |
| `ALLOWED_ORIGINS` | `https://example.com` — empty in production refuses every browser |
| `TRUST_PROXY` | `1` for exactly one proxy hop |
| `DB_SSL` | `true` for a managed/remote database |

Optional, with working defaults:

| Variable | Default |
|---|---|
| `PORT` | `3000` |
| `ACCESS_TOKEN_TTL` | `15m` |
| `REFRESH_TOKEN_TTL_DAYS` | `30` |
| `BCRYPT_ROUNDS` | `12` |
| `SHUTDOWN_DRAIN_MS` | `10000` |
| `AUTH_RATE_LIMIT_MAX` | `20` |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `900000` |
| `COOKIE_SAMESITE` | `strict` |
| `COOKIE_SECURE` | on when `NODE_ENV=production` |

### `VITE_API_ORIGIN` — leave it empty

Build-time, baked into the bundle. For this topology it must be
**unset**.

`src/network/apiConfig.js` resolves the API to the page's own
origin when the port is empty — which is exactly what
`https://example.com` gives. Setting `VITE_API_ORIGIN` would
pin the bundle to one hostname and turn a same-origin deployment
into a cross-origin one, which would break `SameSite=Strict`
cookies.

Set it only if the API genuinely moves to its own domain, and
read the `COOKIE_SAMESITE` note in `.env.example` first.

---

## Proxy requirements

`deploy/nginx.conf.example` is a working reference. Four things
are not optional:

1. **`X-Forwarded-Proto`** — without it `req.secure` is false,
   HTTPS enforcement silently does nothing, and `Secure` cookies
   are set on connections the server believes are plaintext.
2. **`X-Forwarded-For`** — with `TRUST_PROXY=1` this becomes
   `req.ip`, which keys the auth rate limiter and is recorded
   against every refresh token.
3. **WebSocket upgrade headers on `/socket.io/`** — `Upgrade` and
   `Connection`. Without them Socket.IO still works, by falling
   back to HTTP long-polling forever: higher latency, more load,
   and nothing in the logs saying why.
4. **A read timeout above the Socket.IO ping interval** — nginx's
   default `proxy_read_timeout` of 60s will cut idle WebSocket
   connections. The example sets 7 days.

Rate-limit stores are **per-instance** (in-process): limits reset
on restart and do not add up across instances. One Node instance
is the launch shape; a second instance needs a shared store first.

The client already starts on polling and upgrades
(`transports: ["polling", "websocket"]`), which is the
proxy-tolerant order: a websocket-only client fails opaquely
behind a proxy that is not configured for upgrades.

---

## Health checks

| Path | Question | Touches the DB |
|---|---|---|
| `GET /healthz` | Is the process alive? | no |
| `GET /readyz` | Should it get traffic? | yes |

Point **liveness** at `/healthz` and **readiness** at `/readyz`.
Not the other way round: a liveness probe that fails on a
database blip kills the container, which does not fix the
database and does destroy in-flight settlements.

Both return **503 as soon as SIGTERM arrives**, before the drain
finishes. That is deliberate — it lets the load balancer
deregister the instance while it completes the work it already
has.

---

## Shutdown

SIGTERM starts a graceful drain:

1. sweeps and reapers stop
2. the listener stops accepting new connections
3. **in-flight settlements are awaited** (up to
   `SHUTDOWN_DRAIN_MS`)
4. sockets are disconnected, Socket.IO closes, HTTP closes
5. the PostgreSQL pool ends

Step 3 is the one that matters: `settlePaidMatch` owns a
transaction that moves real USDT, and killing it between the
wallet `UPDATE` and the `COMMIT` is the failure this exists to
prevent. Repeated signals join the existing shutdown rather than
starting a second one.

**Give the orchestrator a termination grace period longer than
`SHUTDOWN_DRAIN_MS`.** With the 10s default, a 30s grace is
comfortable. A grace period *shorter* than the drain reintroduces
exactly the problem the drain removes.

---

## Real-money actions are refused until compliance is configured

`POST /api/payments/withdrawals` answers **503
`COMPLIANCE_NOT_AVAILABLE`** in production. That is the current
mechanism, and it is not a configuration problem to work
around: no approved compliance policy exists
(`COMPLIANCE_POLICY_CONFIGURED = false` and
`ALLOWED_JURISDICTIONS = []` in
`server/compliance/ComplianceModel.js`), so
`requireRealMoneyEligibility` cannot decide that any account
is eligible, and every real-money action refuses the same way:

- deposit intents, withdrawal creation;
- paid matchmaking entry and tournament entry;
- paid challenge create / join / rematch (non-zero entry fee);
- USDT shop purchases (priced cue skins and board designs).

Seeing that 503 at launch is the boundary working, not an
outage. It is **not** `WITHDRAWALS_UNAVAILABLE`: the manual
admin withdrawal rail is implemented
(`WITHDRAWAL_SEND_IMPLEMENTED = true` in
`server/config/payments.js`, operator take/paid/failed under
platform-admin auth, no automated payout provider), so the
capability gate passes and the compliance gate is the one
refusing creation. Deposit and payout network allowlists are
likewise empty, so no deposit can be credited and no payout
submitted either.

**`RESERVED` has never meant paid.** It means funds moved from
`available_balance` to `locked_balance` on one wallet row and
stopped being spendable. Nothing has left the platform.

What still works in production, unchanged:

- **Cancelling an existing reservation** —
  `POST /api/payments/withdrawals/:id/cancel`. Gating the way
  back would strand the exact funds the refusal protects.
- **0-fee practice/friendly challenges**, practice MODEL
  matches, and every non-money feature.
- **Promo-balance purchases and Coins spends/rentals** —
  neither is real money. The shop UI's BUY · SOON state and
  the server now agree on priced USDT items.

Local development is unaffected: the sandbox policy passes
every check only when `NODE_ENV` is exactly `development`
(`server/compliance/EligibilityService.js`), which is how the
money paths are exercised at all. Test and production keep
the refusing policy.

Opening real money is the last step of a compliance
programme (licence, jurisdictions, age/KYC/AML/sanctions/geo
vendors), recorded by changing the constants above in
reviewed source — never an environment variable flipped
during a deployment.
