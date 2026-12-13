# CP364 — WINDOWS FINAL VERIFICATION HANDOFF

## CP364 STATUS: **BLOCKED** — handoff artifact delivered

CP364 cannot execute here, for the sixth consecutive checkpoint and for the
same reason. Rather than produce a sixth near-identical BLOCKED report, this
checkpoint delivers the thing its own title asks for: **a handoff**.

```
Executing platform : Linux container (NOT Windows) — no PowerShell
PostgreSQL         : NOT REACHABLE (ECONNREFUSED 127.0.0.1:5432)
Chromium           : NOT INSTALLED (verified — see below)
Deliverable        : scripts/cp364-windows-evidence.ps1
```

---

## What I verified, and one self-correction

| Check | Result |
|---|---|
| Content baseline vs CP362 (6 files, SHA256) | **all 6 OK — byte-identical** |
| Live legacy DB guards | **0** |
| Physics digests | unchanged (all four) |
| Source written by CP364 | none |

### Chromium — I checked rather than assumed, and it matters

`~/.cache/ms-playwright` **does now exist**, which contradicts what I reported
in earlier checkpoints. Inspected rather than waved through: it contains only an
empty `.links` stub, 12 KB, **no `chromium*` directory and no executable**.

So the substantive claim ("no Chromium binary") was correct, but a bare
`Test-Path` / `-d` check — which is what CP363 step 2 and CP364 step 0 both use
— would have reported READY and let the browser matrix start against a browser
that is not there. The handoff script therefore requires a real `chromium*`
directory **and** a `chrome.exe` inside it before declaring Chromium ready.

## The deliverable: `scripts/cp364-windows-evidence.ps1`

One self-contained script. Run it on the Windows host:

```powershell
cd D:\Projects\8ball-web
powershell -ExecutionPolicy Bypass -File .\scripts\cp364-windows-evidence.ps1
```

It writes a full transcript to `docs\CP364-EVIDENCE.txt`. Send that file back
and I can analyse the real results.

### How it differs from the CP356–CP364 scripts, and why

**1. It does not destroy evidence on first failure.**
Those scripts set `$ErrorActionPreference = "Stop"` and `throw` at every layer.
One early failure discarded everything after it — CP357 would have aborted at
step 4 on a DB-less host and never reached the build or the browser matrix. This
script records each layer and continues wherever continuing is still meaningful,
aborting only where a failure makes later layers vacuous.

**2. It classifies from runner output, not exit codes.**
A suite that self-skips for want of a database exits **0**. Every
`if ($LASTEXITCODE -ne 0) { throw }` in the previous scripts would have reported
all 82 DB suites as passing. This one counts `PASS` / `FAIL` / `SKIP` suite lines
and names any suite still skipping *with a live database* — which is the
signal that matters once PostgreSQL is up.

**3. Each browser spec runs independently.**
The CP364 script aborts the matrix on the first failing spec, hiding the other
six. This one runs all seven and records each, with CP350 first since it is the
one that has never executed.

**4. Correct paths.**
`server/net/PlayerDisconnectGrace.js` (not `server/services/…`) and
`src/game3d/physics/PhysicsConstants.js` (not `server/services/…`). Both wrong
paths appeared in recent briefs; CP363 step 14 named a file that does not exist.

**5. Content, never mtimes.**
It hashes six files against the CP362 baselines on entry and rechecks them at
the end, reporting any drift. The mount's timestamps are demonstrably unreliable
— `PlayerDisconnectGrace.js`, written 30 Sep, reports `2026-09-11`.

**6. It carries the CP348 warning.**
`npm ci` deletes `node_modules` entirely. Interrupted, it leaves a broken tree —
that is how CP348 ended with `@dimforge/rapier3d-compat` at 6 of 52 files and a
failing physics digest.

### What it will settle

- **The 82 money-path suites** — first real execution: deposits, withdrawals,
  payouts, escrow, ledger, reconciliation, settlement, abandonment, tournaments.
- **The three-way physics proof** (A == B == C) — unreachable in CP356, CP357,
  CP362 and CP363 because the build never succeeded here.
- **CP350** — the terminal lifecycle matrix, which has never run.
- CP349, CP346-C, CP344, CP345, CP343, CP309.
- **CP348** clean-install reproducibility, via its `npm ci`.

## Required report sections 1–26

All are **NOT RUN** except those recorded above: no Windows version (not
Windows), no PostgreSQL, no Chromium, no `npm ci`, no DB runner, no money-domain
results, no digest B/C, no three-way proof, no build, and none of CP350/349/
346-C/344/345/343/309.

Sections that do have evidence: content baseline (all 6 unchanged vs CP362),
live legacy guards (0), physics digest (unchanged), `package.json` unchanged,
`package-lock.json` carrying only the pre-existing CP347 diff, working tree 132
modified / 214 untracked.

## Classification: **BLOCKED**

## One honest observation

Six consecutive checkpoints — CP356, CP357, CP362, CP363, CP364, and CP350-C
before them — have been blocked by the same three environmental facts. Re-issuing
native-Windows scripts to me will keep producing BLOCKED reports with no new
information, and the last two have told you nothing the one before did not.

The static work is complete. CP351–CP361 closed the scanner defect, the terminal
emitter contract, and all 19 DB guards; the suite now runs 227 suites and 10,457
assertions with zero failures and no phantom reds. Everything still outstanding
requires the Windows host, and `scripts/cp364-windows-evidence.ps1` is built to
capture all of it in one pass.

**CP350 remains BLOCKED.** No browser has run, no match created, no money moved,
no `pool:gameOver` observed from a real socket.
