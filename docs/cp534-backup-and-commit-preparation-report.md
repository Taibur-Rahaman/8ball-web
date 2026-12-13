# CP534 — Backup and Preparation of the First Safe Commits

**Status: PASS.** The backup is complete and verified. All four groups were reviewed and tested in isolation. Groups 1, 2 and 4 are **approved** for a later commit. Group 3 is **dependent** and has to wait for the server integration group, for a reason found during this checkpoint (§3.3). Nothing was staged or committed.

Date: 2026-10-10 · Branch `cp513-held-placement-fix` · HEAD `dbaef0867e357edcce2c73c1e0218ad1ef63b27b`

---

## 1. Backup

| Item | Result |
|---|---|
| Location | `D:\Backups\8ball-web\cp534-20261010-040427\8ball-web` (outside the project directory) |
| Copy log | `D:\Backups\8ball-web\cp534-20261010-040427\robocopy.log` |
| Method | `robocopy /E /COPY:DAT /DCOPY:DAT /XJ`: a full copy of the project directory, including `.git`, every untracked and ignored file, and `node_modules` |
| Size | **8,737 files, 458,277,319 bytes** (≈ 437 MB; 454 MB on disk), plus the log |
| Copy result | Robocopy exit 1 ("files copied, no failures"): 8,737 copied, **0 failed**, 0 mismatched |
| Contents | `.git` (staged index included), all tracked files, all 658 untracked files, ignored files (`.env`, `dist/`, `test-results/`, root `*.log`), `node_modules` |

### Verification

| Check | Result |
|---|---|
| SHA-256 of **every file**, source vs. backup | 8,737 vs. 8,737 entries, **0 differences** |
| HEAD / branch inside the backup | `dbaef08…` / `cp513-held-placement-fix`, identical |
| `git status --short` inside the backup (`--no-optional-locks`, so the backup's index was not rewritten) | 381 entries, **identical** to the source |
| Staged deletion inside the backup | `git diff --cached --name-status` → `D src/game3d/physics/PhysicsTestScene.js` ✅ |
| `git fsck --no-dangling` on the backup | exit 0, no output |
| Deleted file still recoverable from the backup's history | `git show HEAD:src/game3d/physics/PhysicsTestScene.js` → 150 lines ✅ |

**Secrets.** The backup contains `.env`, as a complete backup must. Its values were not read, printed or logged. Treat the backup folder as sensitive, the same as the project directory.

---

## 2. Isolation method (how each group was verified without touching the real tree)

- Every variant is a **fresh `git clone --no-hardlinks`** of the real repository into `%TEMP%\cp534\iso\<variant>`, with `core.autocrlf=false`. Cloning only reads the source `.git`. No `git worktree` was added, so the real repository's metadata is unchanged.
- Group files were copied **byte-for-byte** from the real working tree with `cp -p`, and every copy was confirmed with `cmp`. Deletions were made only in the clone.
- All clones share **one copy** of `node_modules` (`%TEMP%\cp534\iso\node_modules`) through a directory junction. The real `node_modules` was only read.
- **Fidelity check.** For the 213 tracked files that are unchanged in the working tree, the clone matches the real working tree byte-for-byte in **184**. The other **29** differ **only in line endings**: they are stored LF in the index, while the real working tree has CRLF from `core.autocrlf=true`. None of them is in a tested group, the physics digest scope or the build. Examples: `playwright.config.js`, `e2e/support/gameplayHelpers.js`, legacy `src/cues/*`.
- **Database safety.** HEAD's `scripts/run-tests.mjs` has none of the later database tripwires. So suites were run **one by one with `node`**, choosing only suites that don't use the database, with `DB_NAME=cp534_no_such_db`, `DB_PASSWORD` empty, `NODE_ENV` empty and `POOL_SERVER_NO_AUTOSTART=1`. No `.env` was copied into any clone.
- Variants: `v0-head` (control), `v1-gitignore`, `v2-physics`, `v3-digest-only`, `v23-physics-digest`, `v4-wallet`, `vall-1to4`, and one probe, `vprobe-g23-plus-poolmatchstate` (§3.3).

**Suite set (73).** Every `*Test.js` tracked at HEAD under `src/` (67 suites: physics, gameplay, network, table, UI, match, ranking, tournament) plus six server suites that exercise the authoritative simulation without a database: `CalledPocketAuthorityTest`, `DisconnectOwnershipTest`, `PlayerDisconnectGraceTest`, `ServerEnglishAuthorityTest`, `ShotFailureContainmentTest`, `ShotIdentityTest`.

---

## 3. Group reviews

### 3.1 Group 1: `.gitignore` database-backup patterns ✅ APPROVED

**Exact file list:** `.gitignore` (` M`)

**Diff:** +18 lines after `live-schema.txt`. A CP199 comment, then `backups/`, `*.dump`, `*.dump.gz`, `*.sql.gz` and `*.backup`. Nothing removed.

| Finding | Evidence |
|---|---|
| No tracked file is newly ignored | `git ls-files -i -c --exclude-standard` returns nothing |
| No current file on disk is hidden by the new rules | `git status --ignored` shows no match. The `scripts/run-tests.mjs.cpNNN-backup` files end in `-backup`, not `.backup`, so they are not hidden |
| `.env` rules unchanged; `.env.example` still not ignored | `check-ignore` in `v0` and `v1` (below) |
| Purpose | `scripts/backup-database.mjs` (untracked, Group S) defaults `--out` to `backups`. The ignore rule has to exist **before** that script lands |

| Path | HEAD (`v0`) | Group 1 (`v1`) |
|---|---|---|
| `backups/db-2026.dump`, `backups/anything.txt` | not ignored | **ignored** |
| `x.dump`, `y.dump.gz`, `z.sql.gz`, `w.backup`, `sub/backups/q.sql.gz` | not ignored | **ignored** |
| `.env`, `.env.local` | ignored | ignored |
| `.env.example` | not ignored | not ignored |

**Tests:** `SecurityHardeningTest.js` (HEAD version; section G asserts `.gitignore`'s `.env` rules) gives **108/108 on both `v0` and `v1`**. `ReleaseEngineeringTest` also checks the backup patterns, but it is untracked and part of Group S, so it was not run here.

**Dependencies:** none. **Risks:** none found.

### 3.2 Group 2: physics test-harness retirement (CP103) ✅ APPROVED

**Exact file list:**

| File | Status | Diff |
|---|---|---|
| `src/game3d/physics/PhysicsTestScene.js` | **`D ` staged** | −150 (the whole file) |
| `src/game3d/balls/PoolRack.js` | ` M` | −50 / +11: removes `allResting()` and `minimumSeparation()` and adds a "REMOVED IN CP103" note |
| `src/game3d/gameplay/PocketController.js` | ` M` | Comment only: rewrites the "KNOWN CONSEQUENCE" note as an explicit contract (skip pocketed and animating balls before touching `ball.body`) |
| `src/game3d/gameplay/OffTableController.js` | ` M` | Comment only: drops the `PhysicsTestScene.report()` reference |
| `src/game3d/physics/PhysicsWorld3D.js` | ` M` | Comment only (1 line): drops "(PhysicsTestScene)" |
| `server/game/ServerPoolSimulation.js` | ` M` | Removes the unused `_allResting()` (CP103). **Also** two comment corrections, CP96 (`MAX_SIMULATION_STEPS` rationale) and CP15 (RollingModel cadence), with no logic change |

**Callers and references.**

| Removed symbol | HEAD callers outside the removed code | Working-tree callers |
|---|---|---|
| `PhysicsTestScene` (default export), `DEFAULT_BREAK_SPEED` | None. Only two comments, both updated by this group | None (one explanatory comment in `PoolRack.js`) |
| `PoolRack.allResting()`, `PoolRack.minimumSeparation()` | None. Only the old warning comment in `PocketController` | None |
| `ServerPoolSimulation._allResting()` | None. Only its own definition | None |

`PhysicsTestScene.js` imported `PhysicsWorld3D`, `PoolRack`, `TABLE` and `BALL_RADIUS`. Removing an importer cannot break those modules.

**Unrelated changes in the group.** The CP96 and CP15 comment corrections in `ServerPoolSimulation.js` belong to other checkpoints. They are comment-only and can't be separated without hunk staging, so they are **kept in this group** and should be named in the commit message.

**Tests:**

| Variant | Suites | Exit 0 | Assertions passed | Failed |
|---|---|---|---|---|
| `v0-head` (control) | 73 | 73 | 4,296 | 0 |
| `v2-physics` | 73 | 73 | **4,296** | **0** |

Per-suite results are identical to the control. `vite build` exits 0 with **102 modules**, the same as HEAD, so the deleted harness was not in the bundle.

**Dependencies:** none. **Risks:** low. The staged deletion becomes permanent history; the file stays recoverable from `dbaef08` and from the backup.

### 3.3 Group 3: physics boundary test and digest tool ⛔ DEPENDENT, not approved

**Exact file list (for when it is ready):** `src/game3d/tests/PhysicsBoundaryTest.js` (`??`), `scripts/physics-digest.mjs` (`??`)

**Review.**
- `physics-digest.mjs` computes four digests (CP269.1): PHYSICS-TEXT (15 files), PHYSICS-CONST, PHYSICS-SIM (the authoritative simulation run over a fixed shot script) and COLLIDER.
- `PhysicsBoundaryTest` **pins** three of them: text `bd782f9d…`, const `bcc6b451…` and collider `af922cda…`. Section D **temporarily rewrites** `PhysicsConstants.js` and `GameplayScene.js` and restores them (D3 checks the restore). That ran only inside the clones.
- Neither file imports anything changed. The test spawns the script, and the script dynamically imports physics modules and `server/game/ServerPoolSimulation.js`.

**Finding: the pinned text digest includes a server-group file.** The PHYSICS-TEXT scope (`--files`) contains `server/game/PoolMatchState.js`. That file has extensive uncommitted changes (CP216 shot sequence, CP313.4A test-rack seam), and CP533 placed it in **Group S** (server integration). The scope also includes the four group-2 files.

| Variant | Text digest | Assertions | Failing |
|---|---|---|---|
| `v3-digest-only` (Group 3 on HEAD) | `dd080a51…` | 15 pass / **2 fail** | **A1** (text digest), **A4** (scope is 16 files: `PhysicsTestScene.js` still exists) |
| `v23-physics-digest` (Groups 2 + 3) | `ae76d2ed…` | 16 pass / **1 fail** | **A1** |
| `vall-1to4` (Groups 1–4) | `ae76d2ed…` | 16 / **1 fail** | **A1** |
| **Probe:** Groups 2 + 3 + working-tree `PoolMatchState.js` | **`bd782f9d…` = pinned** | **17 / 0** ✅ | — |

The other pinned digests (const, collider) match in every variant, and the C, D and E sections pass everywhere.

**Conclusion.** Group 3 cannot be verified independently. It needs Group 2, because the scope must be exactly 15 files, **and** `server/game/PoolMatchState.js` from Group S. Committing it before Group S would add a failing suite to the branch. It should be committed **with or after** the server integration commit (CP533 #5). This corrects CP533, which listed it as commit #3 based on import analysis alone; that analysis couldn't see a hash pinned over file contents.

Do **not** re-pin the digest to make it pass earlier. That would weaken the assertion and would have to be reverted when Group S lands.

### 3.4 Group 4: remove four unused legacy client wallet files ✅ APPROVED (intent to be confirmed)

**Exact file list:** ` D src/wallet/RewardManager.js` (9 lines), ` D src/wallet/Transaction.js` (15), ` D src/wallet/TransactionManager.js` (23), ` D src/wallet/WalletManager.js` (33). **These deletions are unstaged**, unlike Group 2's.

**Review.** These are trivial stubs from the first commit `aaad98c` ("stable 1v1 pool game"):
- `RewardManager.claimDailyReward()` returns `100`.
- `Transaction` is a plain value object.
- `TransactionManager` is an in-memory array.
- `WalletManager` keeps a **client-side balance** with local `deposit`/`withdraw`. That conflicts with the server-authoritative wallet that replaced it (`src/wallet/WalletModel.js` and `WalletPanel.js`, CP215, part of Group C).

| Reference search | Result |
|---|---|
| `git grep` at HEAD, whole tree, excluding `src/wallet/` | **none** |
| Working tree (`src`, `server`, `e2e`, `scripts`, html, json; excluding `docs`) | **none** |
| Documentation explaining the deletion | **none found.** Only CP533 mentions them |

**Tests:** `v4-wallet` passes **73/73 suites, 4,296 assertions, 0 failed**, identical to the control. `vite build` exits 0 with 102 modules, the same as HEAD, so the files were never bundled.

**Dependencies:** none. **Risk:** the code risk is nil. The **intent** behind the deletion is not documented: nobody recorded why these files were removed. **Confirm before committing** that the deletion was deliberate.

### 3.5 Combined (Groups 1 + 2 + 3 + 4)

`vall-1to4`: all 73 existing suites pass with assertion counts identical to the control (4,296, 0 failed). The only failure is Group 3's own A1, explained in §3.3. `vite build` exits 0 with 102 modules.

---

## 4. Tests run (summary)

| Test | v0 HEAD | v1 | v2 | v3 | v2+3 | v4 | all | probe |
|---|---|---|---|---|---|---|---|---|
| 73 HEAD suites (no database) | 73/73, 4,296 ✅ | — | 73/73, 4,296 ✅ | — | — | 73/73, 4,296 ✅ | 73/73, 4,296 ✅ | — |
| `SecurityHardeningTest` (run separately; not in the 73) | 108/108 ✅ | 108/108 ✅ | — | — | — | — | — | — |
| `git check-ignore` matrix | baseline | ✅ as intended | — | — | — | — | — | — |
| `PhysicsBoundaryTest` | n/a | — | — | 15/2 ❌ | 16/1 ❌ | — | 16/1 ❌ | **17/0 ✅** |
| `vite build` | ✅ 102 modules | — | ✅ 102 | — | — | ✅ 102 | ✅ 102 | — |

Total wall time for one 73-suite run: about 96 s. Logs: `%TEMP%\cp534\results\` (`*.tsv` summaries and per-suite `*.log`). Builds: `%TEMP%\cp534\build-*.log`.

**Not run:**
- Database-backed suites. HEAD's runner has no scratch-database tripwire, so they were deliberately avoided. None of them touches the group files.
- E2E. No group changes browser-facing behaviour.
- The full `npm test`. The working-tree runner and suites belong to Group S and cannot run against HEAD.

---

## 5. Dependencies and risks

| Item | Detail |
|---|---|
| Group 3 → Group 2 + `server/game/PoolMatchState.js` (Group S) | Pinned PHYSICS-TEXT digest (§3.3). Commit with or after CP533 #5 |
| Group 1 before Group S | `.gitignore` must land before `scripts/backup-database.mjs` is committed or used |
| Groups 1, 2, 4 | No dependency on each other or on anything uncommitted. Any order works |
| Staged vs. unstaged deletions | Group 2's deletion is already staged. Group 4's is not. A future `git add` must name Group 4's paths explicitly. **Never `git add -A` / `git add .`**, which would pick up 658 untracked files |
| Unstaged changes beside staged ones | Group 2's five modified files are unstaged. When it is committed, stage exactly the six paths, then check `git diff --cached --stat` shows **6 files** before committing |
| Line endings | `core.autocrlf=true` with no `.gitattributes`. The 29 EOL-only differences (§2) show the repository already holds mixed endings. Committing Group 2 adds no new EOL risk, because its files keep their current bytes |
| Mixed-checkpoint comments | `ServerPoolSimulation.js` carries CP96 and CP15 comment fixes alongside CP103 |
| Group 4 intent | The deletion is undocumented. Needs owner confirmation |

---

## 6. Approval summary

| # | Group | Exact paths | Verdict |
|---|---|---|---|
| 1 | `.gitignore` backup patterns | `.gitignore` | ✅ **Approved** |
| 2 | CP103 physics harness retirement | `src/game3d/physics/PhysicsTestScene.js` (staged D), `src/game3d/balls/PoolRack.js`, `src/game3d/gameplay/PocketController.js`, `src/game3d/gameplay/OffTableController.js`, `src/game3d/physics/PhysicsWorld3D.js`, `server/game/ServerPoolSimulation.js` | ✅ **Approved** |
| 3 | Physics boundary test and digest | `src/game3d/tests/PhysicsBoundaryTest.js`, `scripts/physics-digest.mjs` | ⛔ **Dependent.** Move it to the server integration commit (or right after it) and re-verify there |
| 4 | Legacy client wallet removal | `src/wallet/RewardManager.js`, `src/wallet/Transaction.js`, `src/wallet/TransactionManager.js`, `src/wallet/WalletManager.js` (all ` D`) | ✅ **Approved, conditional on the owner confirming the deletion was intended** |

**Suggested order for the later commit step:** 1 → 2 → 4. For each, `git add -- <exact paths>`, check `git diff --cached --stat`, then commit. Group 3 joins the CP533 #5/#6 integration work.

---

## 7. Real repository: state preserved

| Check | Result |
|---|---|
| HEAD / branch | `dbaef08` / `cp513-held-placement-fix`, unchanged |
| `git status --short` | 381 entries, **identical** to before CP534 (before this report was written; the report lands in the already-untracked `docs/`) |
| Staged | Only `D src/game3d/physics/PhysicsTestScene.js` |
| `git worktree list` | Only the main worktree |
| Stashes | 0 |
| Files modified since the backup was hashed | None (checked with `find -newer`, excluding `node_modules` and `.git`) |
| Stage / commit / reset / stash / clean / checkout | None |

Isolated clones remain in `%TEMP%\cp534\iso\` for reproducibility. They contain no `.env` and can be deleted at any time.

---

## 8. Failed commands and notes

1. `cmd //c mklink /J …` from Git Bash failed ("Invalid switch") because of argument quoting. I used PowerShell `New-Item -ItemType Junction` instead, which worked.
2. A Bash one-liner using `$'\r'` inside command substitution hit a parse error (`unexpected EOF`). I moved it into a script file. This was analysis only.

Nothing else failed.

CP535 not started. The backend/client integration commit was not started.
