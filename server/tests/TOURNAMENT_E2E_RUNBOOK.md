# Tournament E2E — how to run it for real

These tests have **never executed**. They were written and
audited against the current source, but the development sandbox
has no PostgreSQL, so every one of them exits 2 (SKIPPED) there.
Running them on a machine with a real database is the only thing
that will prove the tournament system actually works.

Expect the first run to surface setup problems. That is the point
of the first run.

---

## Verified environment facts

Read from the project, not assumed:

| Item | Value | Source |
|---|---|---|
| Host / port | `localhost:5432` | `.env` |
| Database | `pool_platform` | `.env` `DB_NAME` |
| User | `postgres` | `.env` `DB_USER` |
| Node | v22 (no `engines` pin) | `package.json` |
| `pg` driver | `^8.22.0` | `package.json` |
| Migration command | `npm run migrate` | `package.json` scripts |
| Migrations | `000`–`006` | `database/migrations/` |

**The tests start their own server.** `TournamentE2ESmokeTest`
sets `POOL_SERVER_NO_AUTOSTART=1`, imports `server.js` and calls
`startServer()` on an **ephemeral port** — so no port needs to be
free and you must **not** have `npm run server` running for them.
`TournamentMatchE2ETest` needs no server at all; it drives the
services directly.

Schema each test relies on, and the migration that supplies it:

- `users` → `000_baseline_users.sql`
- `wallets`, `wallet_transactions`, `matches`, `match_players`,
  `matches.entry_fee`, `matches.winner_id`,
  `wallets.available_balance`, `wallets.locked_balance`
  → `002_money_tables.sql`
- `tournaments`, `tournament_players`, `matches.tournament_id`,
  `matches.tournament_match_id` → `004_tournament_escrow.sql`

The scratch database is migrated automatically by the harness, so
you do **not** need to migrate anything by hand for the tests
themselves. `npm run migrate` below is only to confirm your normal
development database is current.

## Prerequisites

1. **PostgreSQL running and reachable** on the host/port in `.env`.
2. **The `.env` the project already uses.** Nothing new to add,
   no credentials to embed. The tests read:
   `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`.
3. **`DB_USER` must be allowed to `CREATE DATABASE`.** This is the
   one privilege people usually lack. The tests check it first and
   skip cleanly with the reason if it is missing — they do not
   half-run.
4. `npm install` completed **on this machine** (the sandbox's
   `node_modules` is Windows-built, which is why the Linux build
   fails there; on Windows that is not an issue).

No PostgreSQL installation is performed by these tests. No
database configuration is modified.

---

## Your data is not at risk

Each test:

1. Reads a **row census of the configured database, read-only.**
2. Creates a **separate scratch database** with a generated name.
3. `assertNotProduction()` refuses to proceed if that name looks
   like a real one — `pool_platform` is explicitly blacklisted.
4. Redirects `DB_NAME` **before importing any application module**
   (`config/database.js` builds its Pool once at load, so a static
   import above the redirect would bind the process to the real
   database — that is a bug this ordering exists to prevent).
5. Drops **only the scratch database** at the end.
6. Re-runs the census and asserts every production table is
   **unchanged**.

There is no `DROP TABLE`, no `TRUNCATE`, no `DELETE FROM users`,
no `DELETE FROM tournaments` anywhere in these files.

---

## If a test ever writes to the configured database

That ordering in step 4 is what keeps the suites off your real
database. It has failed once: a static `import` above the
redirect bound the process to `DB_NAME`, so the services under
test wrote to the configured database while the assertions read
the scratch one. `scripts/inspect-test-residue.mjs` finds what
that leaves behind.

**It is READ ONLY by default.** This only reports:

```bash
npm run inspect:test-residue
```

Deleting is deliberately not wrapped in an npm script. You have
to type it:

```bash
node scripts/inspect-test-residue.mjs --apply
```

`--apply` **refuses** when `DB_NAME` is `pool_platform` or
`NODE_ENV` is `production`, exits non-zero, and says why. The two
checks are independent — either one is enough to refuse. There is
**no override flag**; if rows genuinely need removing from a
production database, that is a reviewed operation with a backup,
not a command-line argument.

Read the read-only report first and satisfy yourself the rows are
residue. Nothing is deleted on a name match alone — a row must
carry both the test username shape and an `@test.invalid` address,
nine entanglement checks must pass, and the whole deletion rolls
back if any non-test balance, ledger row or account moves.

---

## Windows: check PostgreSQL first

PowerShell, from anywhere. None of these change data.

```powershell
# 1. Is the service running?
Get-Service -Name postgresql* | Select-Object Name, Status

# 2. If it is Stopped, start it (needs an elevated shell)
Start-Service -Name postgresql-x64-16      # adjust to the name above

# 3. Is the port actually accepting connections?
Test-NetConnection -ComputerName localhost -Port 5432

# 4. Can the configured user authenticate, and does the db exist?
#    Prompts for the password - do not put it on the command line.
psql -h localhost -p 5432 -U postgres -l
```

If `psql` is not on `PATH`, it ships with the server install, e.g.
`C:\Program Files\PostgreSQL\16\bin\psql.exe`.

**The one privilege that matters:** `DB_USER` must be able to
`CREATE DATABASE`, because every test builds its own scratch
database. `postgres` is a superuser so this is normally fine. To
confirm:

```powershell
psql -h localhost -p 5432 -U postgres -c "SELECT rolcreatedb FROM pg_roles WHERE rolname = current_user;"
```

`t` means you are good. If it returns `f`, the tests will exit 2
with that as the stated reason rather than half-running.

Optional, to confirm your normal dev database is current:

```powershell
npm run migrate
```

## Commands

Run from the project root, one at a time, and keep the output.

```
node server/tests/TournamentE2ESmokeTest.js
node server/tests/TournamentMatchE2ETest.js
node server/tests/TournamentPostgresIntegrationTest.js
```

Exit codes: `0` passed · `1` failed · `2` skipped (no database or
no CREATE DATABASE permission).

---

## What each one proves

**`TournamentE2ESmokeTest.js` — can a tournament be PLAYED?**
Real server on an ephemeral port, real socket.io clients, real
JWTs. Four players register over HTTP, the tournament auto-starts,
both semi-finalists ready up over real sockets, `paidGame:started`
is observed on both clients, the game-over/settlement funnel runs,
the bracket advances, the final is played, finalisation pays out.
This is the one that exercises `settleMatch()`.

**`TournamentMatchE2ETest.js` — can it be CHEATED or double-counted?**
Deliberately does not repeat the above. It proves the properties a
happy path cannot:

- exactly one match row and two `match_players` per bracket node
- the entry fee is charged **exactly once**, verified against
  `wallets.locked_balance` and the `TOURNAMENT_ENTRY` ledger rows
  rather than a service return value
- a third player, a player from the other semi-final, and an
  invented match id are all refused by `canPlayMatch()`
- a duplicate game-over does **not** advance twice, and creates no
  second match row and no duplicate seats (submitted 4×)
- the loser is `ELIMINATED` and cannot re-enter
- the final is created **only after both** semi-finals resolve, and
  is seated by the two winners — never by an eliminated player
- advancing costs nothing extra: no second fee, every stake still
  locked, every bracket match still `entry_fee = 0`

**Known limitation, stated in the file itself:** it sets
`matches.status = 'FINISHED'` and `winner_id` by direct UPDATE
before calling `recordMatchResult()`. Those are exactly the two
columns settlement writes, and the bracket is never touched by
hand — but `settleMatch()` itself is not exercised here. The smoke
test covers that half.

---

## If something fails

Report the failing assertion label and the surrounding output.
The assertions are written to name the invariant they protect, so
a failure should say what broke rather than where.

Do **not** adjust a test to make it pass. If one of these fails on
a real database, that is the first genuine signal we have had
about the tournament system, and the implementation is the thing
to look at.

---

## Still not covered

- **Disconnect / reconnect during a tournament match.** Needs live
  sockets *and* a database. Not written, because writing it blind
  would produce assertions nobody had validated.
- **Client-side progression against a real server.** The UI is
  covered by focused DOM tests, but has never run against real
  socket events.
