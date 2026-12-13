# CP363 — NATIVE WINDOWS DB + BUILD PROOF

## CP363 STATUS: **BLOCKED**

Both named preconditions fail. CP363 stops at step 1 by its own guard, and the
browser matrix in step 16 is correctly never reached.

```
Executing platform : Linux container (NOT Windows)
PostgreSQL         : NOT REACHABLE — ECONNREFUSED 127.0.0.1:5432
Chromium           : NOT INSTALLED — no ms-playwright browser cache
DB suites executed : 0 of 82
Production build   : FAILED — Windows-provisioned node_modules
Three-way physics  : NOT ESTABLISHED — only two captures exist
```

**No DB-backed or build-bracketed evidence is claimed.** Nothing here speaks to
money-path correctness.

---

## 1. PostgreSQL: **NOT AVAILABLE**

`Get-Service postgresql-x64-18` and `Get-NetTCPConnection` are Windows cmdlets
and cannot run here. Measured directly instead: `127.0.0.1:5432` **ECONNREFUSED**,
and no PostgreSQL binaries are installed. Unchanged in cause — nothing installed,
installation blocked (uid 1001, `no_new_privs`), host instance not routable.

## 2. Chromium: **NOT INSTALLED**

Playwright 1.62.1 is present; the `ms-playwright` browser cache does not exist,
so there is no Chromium binary. `--use-angle=d3d11` is Windows-only regardless.

## 3. Full runner: **NOT RUN**

Not executed, deliberately. With no database it would reproduce CP361's
`145 PASS / 0 FAIL / 82 SKIP` — which is not DB-backed verification and would be
misleading under a checkpoint whose purpose is to execute those 82.

## 4. The former 82 DB suites

| | |
|---|---|
| Executed | **0** |
| Skipped | **82** |
| Failed | **0** (nothing ran) |

## 5. Money-path results by domain: **ALL NOT RUN**

Deposits (11), Provider/Payment (12), Withdrawal/Payout (11), Compliance (14),
Escrow/Ledger (5), Reconciliation (4), Settlement (1), Abandonment (6),
Tournament (7), Other DB-gated (11) — **0 executed assertions in every domain.**
The per-suite enumeration is in `docs/CP362-REPORT.md` §D and is unchanged.

## 6 / 7. Physics BEFORE and AFTER DB tests

Identical (two captures, no DB run between them):

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 8. npm audit

`npm audit` → **found 0 vulnerabilities**.

## 9. Dependency tree

```
├─┬ socket.io-client@4.8.3
│ └─┬ engine.io-client@6.6.6
│   └── ws@8.21.1
└─┬ socket.io@4.8.3
  ├─┬ engine.io@6.6.11
  │ └── ws@8.21.1 deduped
  └─┬ socket.io-adapter@2.5.8
    └── ws@8.21.1 deduped
```

CP347 remediation intact: `engine.io@6.6.11`.

## 10. Production build: **FAILED** — platform, not defect

```
Error: [lightningcss minify] Cannot find module '../lightningcss.linux-x64-gnu.node'
exit=1
```

Fourth confirmation of the same cause (CP356, CP357, CP362, CP363):
`node_modules` carries only the **win32** native bindings, verified present with
their `.node` files in CP357. No remediation attempted; no install run.

## 11. Physics AFTER successful build: **DOES NOT EXIST**

## 12. THREE-WAY DIGEST RESULT: **NOT ESTABLISHED**

Two captures exist, not three. The build-bracketed comparison has now failed to
run in **CP356, CP357, CP362 and CP363**. It remains the single physics question
this environment cannot answer, and the one genuinely new thing a Windows run
would settle.

## 13. Content-based source audit — **all six verified identical**

No mtimes used. Every file hash-checked against the SHA256 baseline recorded in
CP362:

```
server/server.js                            OK
server/net/PlayerDisconnectGrace.js         OK
server/services/MatchAbandonmentService.js  OK
server/services/MatchSettlementService.js   OK
src/game3d/gameplay/GameplayScene.js        OK
src/game3d/physics/PhysicsConstants.js      OK
```

**All six byte-identical to the CP362 baseline** — content proof that nothing
changed between CP362 and CP363. This is the first time in the series a
source-stability claim rests on recorded hashes rather than timestamps, and it
is the method that should be used from here on.

For the two files that differ from git HEAD, the deltas are unchanged and
pre-existing: `server/server.js` **+1382 / −13**, `GameplayScene.js`
**+189 / −26**. Of server.js's +1382, only the ~25-line CP346-A
`POOL_DISCONNECT_GRACE_MS` seam is mine; the remainder predates this session's
work and I do not claim to account for it line by line.

**Path error in the brief:** step 14 names `server/services/PhysicsConstants.js`.
That file does not exist — the real path is
`src/game3d/physics/PhysicsConstants.js`, which is what was verified. (Step 14
also names `server.js` without its directory.)

## 14. Package diff

`package.json`: **UNCHANGED.**
`package-lock.json`: 9 insertions / 10 deletions — pre-existing CP347 work
(`engine.io 6.6.9→6.6.11`, `@xmldom/xmldom`, `qs`). CP363 ran no install.

## 15. git status

```
132 modified, 214 untracked
```

Unchanged since CP354. **CP363 wrote no file of any kind** — no source, no tests,
no lockfile, no docs other than this report.

## Guard state

Live legacy DB guards: **0**. CP359/CP360/CP361 normalization still holds.

---

## 16. Decision gate: **STOP — browser matrix not reached**

The gate requires PostgreSQL, 82 DB suites executed, 0 DB failures, physics
unchanged, clean audit, successful build, three-way digest match, and Chromium.
**Four of the eight fail.** The browser regression matrix was correctly not
attempted, and no layer was reinterpreted as PASS.

## Classification: **BLOCKED**

Of the fifteen required sections, the five that constitute the checkpoint's
purpose — 3 (runner), 4 (the 82), 5 (money-path), 11 (post-build physics),
12 (three-way digest) — have no evidence.

What CP363 did establish: all six tracked source files are hash-identical to the
CP362 baseline; audit clean; dependency remediation intact; guards still
normalized; 41 tests in 31 files register under the D3D11 config.

## A standing note on this environment

Five consecutive checkpoints (CP356, CP357, CP362, CP363, and CP350-C before
them) have been blocked by the same three facts: no PostgreSQL, no Chromium, and
a Windows-provisioned `node_modules`. Further checkpoints written for native
Windows will keep returning BLOCKED from here, with no new information.

The work that *can* be done here is static: source audits, contract
reconciliation, scanner and guard integrity, and spec authoring — which is what
CP351 through CP361 delivered. Everything now outstanding needs the Windows
host:

1. The DB-backed run of the 82 money-path suites.
2. `npm run build`, and with it the three-way physics digest proof.
3. The browser matrix: CP350, CP349, CP346-C, CP344, CP345, CP343, CP309.
4. CP348 clean-install reproducibility (`npm ci`).

**CP350 remains BLOCKED.** No browser has run, no match created, no money moved,
no `pool:gameOver` observed from a real socket.
