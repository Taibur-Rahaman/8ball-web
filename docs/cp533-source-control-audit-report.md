# CP533 — Source-Control and Change-Inventory Audit

**Status: PASS (audit complete). The commit plan in §5 is a proposal, not yet verified in a clean worktree.**

The whole working tree is inventoried and classified, and dependencies are mapped. Nothing was modified, staged, committed, reset, stashed or deleted. The working tree **cannot** be committed as many small, independent, per-checkpoint commits. The server, client, test and E2E changes depend on one another in both directions. §5 gives an ordered plan of **4 safe standalone commits plus 3 integration commits**, and §6 lists what must stay out of Git until someone decides.

Date: 2026-10-10 · Branch `cp513-held-placement-fix` · HEAD `dbaef0867e357edcce2c73c1e0218ad1ef63b27b`

---

## 1. Branch, HEAD and initial Git status

| Check | Result |
|---|---|
| Branch | `cp513-held-placement-fix` ✅ |
| HEAD | `dbaef08` "test: add reproducible CP342 and CP343 E2E support" (2026-10-09 18:02 +0600) |
| Other branches | `master` = `4a64df4`, an ancestor of HEAD, 4 commits behind. `archive-cp517-adapter-sequence` = `6331f2e`, 1 commit not on HEAD (§3.6) |
| `main` | **Does not exist.** The default branch is `master` (§8, failed command 1) |
| Remote | **None configured.** Nothing has ever been pushed, so the working tree and `.git` are the only copies |
| Stashes | None |
| `core.autocrlf` | `true`, and there is no `.gitattributes`. Every `git diff` prints "LF will be replaced by CRLF". This is cosmetic, but commits will normalise line endings |

### Status counts

| Measure | `git status --short` (directories collapsed) | `git status --short -uall` (every file) |
|---|---|---|
| Total entries | **381** | **782** |
| Modified, unstaged (` M`) | 119 | 119 |
| Deleted, unstaged (` D`) | 4 | 4 |
| Deleted, **staged** (`D `) | 1 (`src/game3d/physics/PhysicsTestScene.js`) ✅ preserved | 1 |
| Untracked (`??`) | 257 | 658 |
| Added (`A`) / renamed / copied | 0 | 0 |

- `git diff --stat` (unstaged): **123 files changed, 27,035 insertions(+), 2,196 deletions(-)**.
- `git diff --cached --stat`: **1 file, 150 deletions(-)**, the staged `PhysicsTestScene.js` deletion.

### The status count over the last five reports is consistent

| Report | Entries | Delta explained by |
|---|---|---|
| CP530F | 373 | — |
| CP531 | 374 | `+ cp530f-report.md` |
| CP532 | 375 | `+ server/tests/TestOverrideProductionGateTest.js` |
| CP532A | 381 | `+ server/start-development.js`, `+ server/tests/EnvironmentGatingTest.js`, and newly modified `package.json`, `wallet.routes.js`, `match.routes.js`, `ProductionGateTest.js` |
| CP533 (this audit) | 381 → 381 | This report lands inside the already-untracked `docs/` |

CP531's figure of "119 files modified" was 115 ` M` + 4 ` D`. CP532A added 4 more ` M`, so there are now 119 ` M` + 4 ` D`. There is **no conflict** between the reports and the working tree.

The required files are all present and untouched: `cp530f-report.md`, `docs/cp531-launch-readiness-report.md`, `docs/cp532-production-safety-report.md` and `docs/cp532a-environment-gating-report.md`.

---

## 2. Inventory by subsystem

### How files were classified (the evidence)

1. **Checkpoint tags.** For modified files, the `CPnnn` markers in the **added lines** of `git diff`. For untracked files, the markers in the file. These tags are the author's own annotations, so they suggest provenance but do not prove it.
2. **Imports.** A static analysis of every relative `import` and `import()` in changed JS files: 1,700 edges, with **named exports checked against the HEAD version** of each imported file.
3. **Source-scan coupling.** Tests that `readFile` other parts of the tree, found by regex.
4. **File timestamps.** Used only for ordering hints.

Per-file data is in `%TEMP%\cp533\` (`evidence.tsv`, `modified-cps.tsv`, `deps.tsv`, `named.tsv`, `classified.tsv`).

**How to read the "Commit" column:** **Indep** = safe to commit on its own. **Group** = must be committed with its named dependencies. **Investigate** = needs a decision first. **Exclude** = do not commit.

### 2.1 Gameplay and physics (8 entries)

| Files | Status | Kind | Evidence | Related tests | Commit |
|---|---|---|---|---|---|
| `src/game3d/physics/PhysicsTestScene.js` | **`D ` staged** | prod (removal) | `PoolRack.js:287` "REMOVED IN CP103 … only caller was PhysicsTestScene, retired in the same pass" | — | **Group A** |
| `src/game3d/balls/PoolRack.js` (−50: `allResting`, `minimumSeparation`) | ` M` | prod | CP103. Nothing else calls the removed methods (grep) | physics suites | Group A |
| `src/game3d/gameplay/OffTableController.js`, `src/game3d/physics/PhysicsWorld3D.js` | ` M` | prod (comments only) | Remove references to `PhysicsTestScene` | — | Group A |
| `src/game3d/gameplay/PocketController.js` | ` M` | prod | CP103 dead-code removal (`_allResting`) | — | Group A |
| `server/game/ServerPoolSimulation.js` | ` M` | prod (comments) | CP15/CP96/CP103 comment corrections, no logic | `ServerPhysics*` | Group A |
| `src/game3d/tests/PhysicsBoundaryTest.js`, `scripts/physics-digest.mjs` | `??` | test / tool | CP269 | itself | Group A (or Indep) |

The import simulation (§3.2) shows **0 unresolved imports** for this group on top of HEAD.

### 2.2 Multiplayer and networking (5 entries)

| Files | Status | Kind | Evidence | Commit |
|---|---|---|---|---|
| `server/game/PoolMatchState.js` (+270) | ` M` | prod | CP216 (authoritative shot sequence, `SHOT_REJECT`), CP313.4A test-rack read-only seam | Group **S** (server.js uses it) |
| `src/game3d/network/PoolNetworkAdapter.js` (+254) | ` M` | prod | CP216 sequence mirroring, CP530B stale pending shot. **Contains** archive commit `6331f2e` (§3.6) | Group **C** |
| `src/game3d/network/tests/ClientShotDedupTest.js` | ` M` | test | Byte-identical to the archive branch's version | Group C |
| `src/game3d/network/tests/StalePendingShotTest.js` | `??` | test | CP530A/B | Group C |
| `src/network/NetworkManager.js` | ` M` | prod (3 lines) | No tag. Read by `DeploymentReadinessTest`, `AuthCookieSecurityTest` and `DevMoneyEndpointAuthTest` | Group C |

The server side of multiplayer (disconnect grace, abandonment, CP344–CP350 reconnect, CP399–CP402 waiting reaper, CP492 turn timeout) lives **inside `server/server.js`**, which mixes 29 checkpoint tags (§3.1).

### 2.3 Wallet, escrow, ledger, settlement, deposits, withdrawals, payouts (57 status entries ≈ 100 files)

**Modified (12):** `server/services/WalletService.js` (+1007/−575, CP180), `server/wallet/LedgerReconciliation.js`, `server/payments/{PaymentCreditProcessor, PaymentEventIngestion, PaymentEventRecovery, WithdrawalService}.js`, `server/config/payments.js` (CP178/179, `WITHDRAWAL_SEND_IMPLEMENTED`), and the routes `payments`, `paymentIntents`, `withdrawals`, `health` and `tournament`.

**Untracked:**

| Directory / files | Count | Purpose (from names, tags and tests) |
|---|---|---|
| `server/payments/*` (26 new) | 26 | Deposit/withdrawal state machines, provider contracts, payout worker, network/validator/activation contracts, production approval/activation services |
| `server/providers/nowpayments/*` | 7 | NOWPayments adapter, signature, status, client |
| `server/reconciliation/*` | 15 | Discrepancy, run and audit stores; deposit reconciliation; drift and control-plane recovery; alert sink |
| `server/audit/*`, `server/auth/*` | 4 + 6 | Approval audit and verification; operator and production-approval authorities |
| `server/network/*` | 3 | Canonical deposit/payout network registries |
| `server/operations/*` | 9 | Backups (job, scheduler, retention, verification), operational metrics |
| `server/lifecycle/WorkerTracker.js` | 1 | Background worker lifecycle |
| `server/wallet/{WithdrawalCancellationAdapter, WithdrawalReviewService, WithdrawalSettlementService}.js` | 3 | Withdrawal lifecycle |
| `server/config/deposits.js`, `server/routes/reconciliation.routes.js` | 2 | Deposit rail flag; reconciliation HTTP |
| `scripts/{backup-database, restore-database, verify-database-backup, report-backup-retention, grant-operator-authority, cp402-host-check}.mjs` | 6 | Operator tooling (CP188, CP199, CP208–CP211, CP402) |

- **57 of these untracked modules are imported, directly or transitively, by the modified `server/server.js`** (list in §3.1).
- **27** are not reachable from `server.js`. They are exercised only by tests or scripts (production-approval/activation control plane, `DepositReconciliation`, `MoneyRailReadiness`, `WithdrawalReviewService`, `nowpayments/client.js`, `BackupRetentionPolicy`). This is consistent with CP531: the money rails are built but **not wired to live**.
- Kind: production code. Commit: **Group S** (atomic, §3).

### 2.4 Compliance and environment gating (8 + 7 entries)

| Files | Status | Evidence | Commit |
|---|---|---|---|
| `server/compliance/*` (7) | `??` | CP222 compliance gate. Imported by `server.js` and four routes | Group S |
| `server/config/environment.js` (+415) | ` M` | CP346 grace, CP532 timing gate, CP532A opt-in gating | Group S |
| `server/start-development.js` | `??` | CP532A | Group S |
| `server/routes/{wallet,match}.routes.js` | ` M` | CP532A only | Group S |
| `server/server.js` (+1412) | ` M` | 29 tags, CP84…CP532A | Group S |
| `package.json` | ` M` | CP532A `"server"` script | Group S |
| `.env.example`, `DEPLOYMENT.md` | ` M` | CP532A docs | Group S (they describe Group S) |
| `scripts/preflight-production.mjs` | `??` | CP200, CP532 | Group S (imports `TEST_ONLY_TIMING_OVERRIDES`, which is new) |

### 2.5 Database migrations and configuration (22 + 2 entries)

| Files | Status | Evidence | Commit |
|---|---|---|---|
| `database/migrations/012…033_*.sql` (22) | `??` | Tables: `withdrawals` (012–014, 020–021), `withdrawal_destinations`, `user_authorities` (015), `reconciliation_*` (016–018, 023–024, 032–033), `payment_events` (019), `production_approval_*` / `production_activation_*` (022, 025–031) | **Group S** (§3.3) |
| Missing `009` | n/a | **Intentional:** `PaymentEventIngestionTest` 0c asserts that no `009*` exists | — |
| `package-lock.json` | ` M` | Transitive bumps only: `@xmldom/xmldom` 0.8.13→0.8.15, `engine.io` 6.6.9→6.6.11, `qs` 6.15.3→6.16.0. `package.json` dependencies unchanged. **Origin unknown** (`npm audit fix` or a reinstall?) | **Investigate**, then Indep |
| `.gitignore` | ` M` | CP199: ignores `backups/`, `*.dump`, `*.dump.gz`, `*.sql.gz`, `*.backup` (pg_dump safety) | **Indep** |
| `vite.config.js` | ` M` | CP272/273 API proxy | Group C |
| `.env` | ignored (`.gitignore:33`), not tracked | Not read and not printed | Never commit |

### 2.6 UI, mobile, lobby, venue progression and client wallet (61 entries)

| Area | Files | Status | Tags | Commit |
|---|---|---|---|---|
| Lobby, tournaments, leaderboard, profile | `LobbyView`, `LeaderboardView`, `ProfileView`, `Tournament{Detail,JoinDialog,Lobby,Overlay,Result}View`, `ViewState`, `AppShell`, `MatchResultView` + 10 modified tests | ` M` | CP163–CP176, CP215, CP274, CP313–CP314 | Group C |
| Feedback / overlay primitives | `Feedback.js`, `designTokens.js`, `overlayPrimitive.js` + `FeedbackTest`, `FeedbackSafetyGuardTest`, `LobbyViewFeedbackTest` | `??` | CP163–CP170 | Group C (modified views import them) |
| Waiting state / CP530 | `GameplayScene.js`, `GameplayHUD.js`, `HudModel.js` (` M`), `waitingFeedback.js`, `WaitingFeedbackTest`, `WaitingHudTest` (`??`) | mixed | CP529, CP530B–E | Group C |
| Client wallet | `WalletPanel.js`, `src/wallet/WalletModel.js`, `WalletPanelTest` (`??`), `src/network/WalletClient.js` (` M`), and 4 deleted legacy `src/wallet/{RewardManager, Transaction, TransactionManager, WalletManager}.js` (` D`, unreferenced anywhere) | mixed | CP215 | Group C. The 4 deletions are **Indep** |
| Venue / table visuals | `PoolTable.js`, `TableEnvironmentConfig.js`, `TableMaterials.js`, `Pool3D.js` + `TableEnvironmentConfigTest` (` M`); `VenueDecorTest`, `RailDecorationVisibilityTest`, `tests/support/gameplayProjection.js` (`??`) | mixed | CP270–CP271, CP316–CP325 | Group C |
| Mobile / input | `InputController3D.js`, `AimPowerUI.js`, `CueBallEnglishUI.js`, `style.css` (` M`); `MobileSafetyTest`, `MobileControlSafetyTest` (`??`) | mixed | CP170–CP176, CP309–CP313 | Group C |
| Shell / API config | `main3d.js`, `src/network/apiConfig.js` (` M`) | ` M` | CP71, CP272–CP273 | Group C |
| Arena tokens | `arenaTokens.js` + `ArenaTokensTest` (`??`) | `??` | CP528. **Nothing in the app imports it yet**, only its test | Group C (or Indep) |
| Local seat | `LocalSeatIdentityTest` (`??`) | `??` | CP269 | Group C |

### 2.7 Automated tests and E2E infrastructure (148 + 33 entries)

**Server tests.** 49 ` M` + 99 `??` (92 suites + 7 support files). Each suite follows its subsystem: money/compliance/reconciliation/ops suites belong to Group S, and the CP532/CP532A gate suites to Group S.

- **Seventeen modified suites** import the new untracked `server/tests/support/compliancePolicy.js`.
- **Five** import `support/depositObservation.js`.
- `support/scratchDatabase.js` (` M`) **applies every migration in the directory** to each scratch database.

**Test runner.** `scripts/run-tests.mjs` (` M`, +561) is required by Group S: `TestRunnerParserTest` and `TestDatabaseBoundaryTest` import 7 new exports from it, and CP532A makes it force `NODE_ENV=test`.

**E2E.**

| Files | Status | Evidence | Commit |
|---|---|---|---|
| `e2e/support/testEnvironment.js` (+475) | ` M` | Spawns **`scripts/browser-gameplay-qa.mjs`** (HEAD spawns `server/server.js`). Exports `CP309/311/344…350_PAIR(S)` | **Group E** (needs S) |
| `e2e/gameplay-shot.spec.js` (+3622) | ` M` | 35 tags CP30…CP285 | Group E |
| `scripts/browser-gameplay-qa.mjs` | `??` | CP275, CP288, CP532A. Imports server config and compliance | Group S (two server suites test it) |
| Regression specs `cp309`, `cp311`, `cp3131`, `cp344`, `cp345`, `cp346`, `cp346c`, `cp349`, `cp350` | `??` | Each imports its `*_PAIR` export, which exists only in the modified `testEnvironment.js` | Group E |
| Diagnostic / measurement specs `cp286`–`cp295`, `cp298`; configs `cp301-*-config.js`, `cp301-webserver-minimal.spec.js`; root `cp309c-d3d11-playwright.config.js` | `??` | CP286–CP302 renderer and scheduling forensics. CP531 says they were "not run (measurement only)" | **Investigate** (keep as a separate optional commit, or archive) |
| Windows evidence scripts `scripts/cp201-*.ps1`, `cp212-*`, `cp364-*`, `cp392-*`, `cp398-*`; analysis `cp327-screenshot-analysis.mjs`, `cp330-gradient-analysis.mjs` | `??` | One-off checkpoint evidence tooling | **Investigate** |

### 2.8 Documentation and checkpoint reports

| Files | Status | Evidence | Commit |
|---|---|---|---|
| `docs/*.md`: 154 Markdown files covering CP158–CP402 and CP531–CP533 | `??` | Checkpoint reports and policies (e.g. `CP203_OPERATIONS_POLICY.md`, `CP207_POSTGRESQL_LIVE_CLOSURE.md`) | **Group D** (Indep, docs only) |
| Root `CP269-*.md` (4), `CP327-Claude.md`, `cp530f-report.md` | `??` | Checkpoint reports outside `docs/` | Group D (moving them into `docs/` is optional and needs a decision) |
| `docs/cp3xx-{artifacts,after,baseline,clean}/` | `??` | **≈ 202 MB total**: 96 PNG, 38 ZIP, plus logs. Largest: cp334 38 MB, cp335 37 MB, cp336 30 MB, cp342 20 MB | **Exclude** from normal Git (§6) |
| `docs/cp338-artifacts/backup/*.js`, `docs/cp342-artifacts/*.before-*` | `??` | Pre-edit source snapshots. They import paths that don't exist (by design) | Exclude, with the artifacts |

**Secret scan.** A scan of all untracked text files for private keys, `sk_live_`, AWS keys, and `DB_PASSWORD=` / `JWT_SECRET=` found **only test fixtures, detector patterns and sentinel values**. Examples: `ReconciliationHttpTest.js:1033` is a truncated fake PEM; `CP203_OPERATIONS_POLICY.md:325` lists detector prefixes; `CP207_POSTGRESQL_LIVE_CLOSURE.md:198` is a "CP2…" sentinel. **No real credential was found.** Values were masked and none are printed here.

### 2.9 Generated files, temporary artifacts, unknown ownership (29 entries)

| Files | Evidence | Commit |
|---|---|---|
| `scripts/run-tests.mjs.cp469/470/471-backup` | Three identical copies (md5 `22de7c…`) | **Exclude** |
| `scripts/run-tests.mjs.cp477…488-backup`, `.cp491-pre-restore` | Ten identical copies (md5 `48dd4c…`). Neither variant matches HEAD or the working tree | Exclude |
| `server/tests/*.js.cp4xx.*.bak` (9) | Timestamped pre-edit copies, CP411–CP429 | Exclude |
| `.cp502-backup/cp288.js` | **Identical** to `e2e/cp288-active-gameplay-scheduling.spec.js` | Exclude |
| `.cp502-backup/cp290.js` | Differs from the tracked `e2e/cp290-render-isolation.spec.js`. It is the pre-CP502 copy | Exclude (keep on disk) |
| `test-results-backup-20260928-014827/` | Playwright output | Exclude |
| `CP434-20261006-123816.txt`, `CP434-…-123828.txt` (1.2 MB), `CP435-…-162503.txt` (0.9 MB) | **PowerShell transcripts.** They include file-path listings and command output from this machine. No credential matched the scan, but transcripts can capture host details | **Exclude** |
| `Design Source/` (`8ball-pool-arena-ui-handoff.md` 726 KB, `…-screens.zip` 290 KB) | External UI handoff (CP528 arena tokens likely derive from it). **Ownership and licence unknown** | **Investigate** |

---

## 3. Dependencies between related files and migrations

### 3.1 `server/server.js` is the hub: it cannot be committed without about 70 other files

`server.js` (` M`) directly imports **13 untracked modules**: `compliance/ComplianceModel`, `compliance/EligibilityService`, `lifecycle/WorkerTracker`, `operations/MetricsCollector`, `operations/OperationalMetrics`, `payments/PayoutRecoveryWorker`, `reconciliation/{AlertSink, ApprovalDriftReconciliation, ControlPlaneRecoveryReconciliation, ReconciliationDiscrepancyStore, ReconciliationOperationalState, ReconciliationRunStore}` and `routes/reconciliation.routes.js`.

Its transitive closure reaches **57 untracked and 16 modified** production files (audit, auth, compliance, network, operations, payments, providers, reconciliation, wallet, config, routes and services).

Other tracked files that import untracked modules:
- `PaymentCreditProcessor.js` → `ExecutionComplianceGate`, `DepositProviderContract`, `RefusalDisposition`
- `WithdrawalService.js` → `WithdrawalDestinationService`
- `payments.routes.js` → `config/deposits`, `providers/nowpayments/{adapter,config}`
- `paymentIntents.routes.js`, `tournament.routes.js`, `withdrawals.routes.js` → `compliance/*`
- `health.routes.js` → `operations/MetricsCollector`

### 3.2 The dependency runs both ways, so "additive first" does not work

Untracked modules use **exports that exist only in the modified versions** of tracked files:

| Modified file | New export | Required by (untracked) |
|---|---|---|
| `server/config/payments.js` | `WITHDRAWAL_SEND_IMPLEMENTED` | `MetricsCollector`, `MoneyRailReadiness`, `NetworkActivationContract`, `ProductionActivation{,Execution}Service`, `payoutProvider` + 4 suites |
| `server/config/environment.js` | `PRODUCTION_DATABASE_NAMES`, `armNonProduction`, `DEVELOPMENT`, `TEST`, `TEST_ONLY_TIMING_OVERRIDES`, … | `audit/ApprovalVerificationService`, `start-development.js`, `preflight-production.mjs`, gate suites |
| `server/services/WalletService.js` | `WALLET_WITHDRAWAL_ERROR` | `wallet/WithdrawalCancellationAdapter` |
| `server/payments/PaymentEventRecovery.js` | `PAYMENT_EVENT_MAX_ATTEMPTS` | `reconciliation/DepositReconciliation` |
| `scripts/run-tests.mjs` | `classifySuiteStatus`, `parseSuiteSummary`, `testSuiteEnvironment`, `NO_DATABASE_SELECTED`, … | `TestRunnerParserTest`, `TestDatabaseBoundaryTest` |
| `server/tests/support/scratchDatabase.js` | `isScratchDatabaseName` | `TestDatabaseBoundaryTest` |
| `e2e/support/testEnvironment.js` | `CP309_PAIRS`, `CP309_STAKE`, `CP311_PAIRS`, `CP344…CP350_PAIR` | 9 untracked E2E specs |
| `src/game3d/table/TableEnvironmentConfig.js` | `DECOR_LIMITS` | `VenueDecorTest` |
| `src/game3d/ui/Tournament{Detail,Lobby}View.js` | `isCodeShaped` | `FeedbackSafetyGuardTest` |

**No export was removed.** Every export in a HEAD version of a modified file still exists in its working-tree version, so committing the working tree breaks no HEAD caller.

**Import simulation.** I simulated committing the chunks in order and checked every relative import and named export against "earlier chunks = working tree, everything else = HEAD":

| Order | Unresolved after each step |
|---|---|
| physics → server → client → e2e | 0 → 0 → 0 → 0 |
| physics → client → server → e2e | 0 → 0 → 0 → 0 |

The only hit was one regex false positive: `TournamentPlayabilityTest` → the directory `server/services/`. The four groups are **import-consistent in either order**.

### 3.3 Migrations must ship with Group S

- Schema-dependent code: `withdrawal_destinations` (013) ← `WithdrawalService` (` M`), `WithdrawalDestinationService`, `ExecutionComplianceGate`. `reconciliation_runs` (017) ← `server.js` (` M`), `ReconciliationRunStore`. `user_authorities` (015) ← `OperatorAuthorityService`, `ReconciliationAuthority`. `production_approval_*` / `production_activation_*` (022, 025–031) ← the approval/activation services. `reconciliation_discrepancies` (016, 023, 024, 032, 033) ← the stores and contracts.
- `scratchDatabase.js` runs **every** file in `database/migrations/`, so every DB-backed suite depends on the full 012–033 set.
- **Migration risk.** `database/migrate.js` records applied migrations **by name only, with no checksum**. Several older migrations were edited **after** newer ones were written: `016`, `018`, `019` and `033` all have mtimes of 09-25 01:49–01:52, while `017`, `020`–`032` date from 09-17 to 09-23. `019` is tagged CP217/CP218 but sits between CP190-era `018` and CP180/CP219-era `020`. A database that applied an earlier version of an edited migration **will not re-run it** and will silently differ from the files. Any long-lived dev/staging database should be checked before these are committed as canonical (§6).

### 3.4 Tests that read other subsystems' source (not visible to import analysis)

Server suites `readFile` client and script sources:
- `DevMoneyEndpointAuthTest` reads `PoolNetworkAdapter`, `AppShell`, `LobbyView`, `NetworkManager` and `WalletClient`.
- `CommercialMoneyRailReadinessTest` reads `WalletPanel.js` (untracked).
- `AuthCookieSecurityTest` reads `main3d`, `AppShell`, `apiConfig` and `NetworkManager`.
- `ConcurrentJoinTest` reads `LobbyView`.
- `ServerEnglishAuthorityTest` reads `GameplayScene`.
- `BrowserGameplayQaLauncherTest` and `BrowserQaMatchmakingReachabilityTest` read `browser-gameplay-qa.mjs`.
- `ReleaseEngineeringTest`, `ProductionOperationsTest`, `BackupOperationsTest` and `RestoreGuardTest` read the backup/restore/preflight scripts.

**Consequence:** if Group S is committed **before** Group C, some of these source-scan assertions will run against the HEAD client files and are likely to fail **at that intermediate commit**. The full suite has only ever been verified with everything present (§4).

### 3.5 Logically related changes split across files

- **CP103 harness retirement** spans 6 files plus the staged deletion (Group A).
- **CP532/CP532A environment gating** spans `environment.js`, `server.js`, two routers, `start-development.js`, `package.json`, `run-tests.mjs`, `browser-gameplay-qa.mjs`, `preflight-production.mjs`, `.env.example`, `DEPLOYMENT.md` and 9 test suites.
- **CP530 waiting / stale pending shot** spans `GameplayScene`, `GameplayHUD`, `HudModel`, `PoolNetworkAdapter`, `waitingFeedback` and 3 tests.
- **CP216 shot sequence** spans `PoolMatchState.js` (server), `server.js`, `PoolNetworkAdapter.js` (client) and `ClientShotDedupTest`. **It crosses Group S and Group C.**
- **Mixed-checkpoint files cannot be split by file:** `server.js` (29 tags), `gameplay-shot.spec.js` (35), `ReconciliationWiringTest` (39), `PaymentConcurrencyTest` (36), `WithdrawalSchemaTest` (33). Splitting them by checkpoint would need hunk-level staging, which was not analysed and would need careful manual review.

### 3.6 Duplicates, superseded and possibly accidental items

| Item | Finding |
|---|---|
| Branch `archive-cp517-adapter-sequence` commit `6331f2e` (CP513 "mirror the server shot sequence") | **Already contained in the working tree.** `ClientShotDedupTest.js` is identical. In `PoolNetworkAdapter.js` the archive's added lines are present, and the working tree has 170 further lines. Committing the working tree supersedes it. **Do not merge or cherry-pick it** (that would conflict); keep the branch for history |
| HEAD commits `e9a61f1`…`dbaef08` | Committed selectively from this working tree. `dbaef08` notes that it was verified in a clean worktree (CP520c) |
| `.cp502-backup/cp288.js` | Byte-identical duplicate of `e2e/cp288-…spec.js` |
| 13 `run-tests.mjs.*-backup` / `pre-restore` files | Two distinct contents, 3 + 10 duplicates |
| `src/wallet/{RewardManager, Transaction, TransactionManager, WalletManager}.js` (` D`, not staged) | No references anywhere in `src`, `server`, `e2e` or `scripts`, at HEAD or in the working tree. Legacy code superseded by `WalletModel` and `WalletPanel` (CP215). **Probably intentional.** Note that this deletion is *unstaged*, unlike `PhysicsTestScene` |
| `src/game3d/ui/arenaTokens.js` | Not imported by the app, only by its test. It may be incomplete work (CP528) |
| `package-lock.json` | A transitive bump of unknown origin |
| Dead legacy code at HEAD (`src/server/*`, `src/scenes/BootScene.js`, `src/game3d/tests/BundleSplitTest.js`) | Has unresolved imports **already at HEAD**. This predates the working tree and is out of scope, but worth noting |

### 3.7 Conflicts with the CP530F / CP531 / CP532 / CP532A reports

**None found.** The status counts reconcile (§1). CP531 R3 ("money, compliance and reconciliation code and migrations 012–033 untracked; 119 files modified") still holds exactly. CP532A's file list matches the working tree. The CP530F claims concern runtime behaviour, not the tree.

---

## 4. Baseline verification

No tests were run for this audit. I reused the CP532A results, after showing they apply to the current tree **unchanged**:

- A search for files newer than `%TEMP%\cp532a-logs\final-npmtest.log` (excluding `node_modules` and `.git`) found **only `docs/cp532a-environment-gating-report.md`**. The last code or document edit before that, CP532A's `.env.example` comment fix, happened before the full run started.
- Baseline from that run, on this exact tree: **`npm test` 238 suites, 235 passed, 0 failed, 3 partial** (`TournamentEscrowSecurityTest`, `TournamentLifecycleTest`, `TournamentLiveLifecycleTest`: fixtures not seeded, pre-existing). **25,085 assertions passed, 0 failed.** `npm run build` exit 0. Browser `gameplay-shot` and `cp3134` passed on hardware GL.
- **Not verified:** any **intermediate** commit state from §5. The baseline covers only "HEAD + everything".

No server timeout, abandonment sweep or money-safety behaviour was touched. No deposits, withdrawals or paid matches were enabled.

---

## 5. Proposed ordered commit plan

**Before any commit:** take an out-of-repository copy of the whole working tree, excluding `node_modules`. There is no remote, so `.git` and the working tree are the only copies. Then verify each commit in a **clean `git worktree`** at that commit, as CP520c did, before making the next one.

Commits 1–4 are low-risk and independent. 5–7 are the integration. 8 is documentation.

| # | Commit | Exact contents | Why this boundary | Verify at this commit |
|---|---|---|---|---|
| 1 | `.gitignore`: ignore database backups (CP199) | `.gitignore` | Standalone. **Must come before** any backup script is used or committed | `git check-ignore backups/x.dump` |
| 2 | CP103: retire the physics test harness | **staged** `D src/game3d/physics/PhysicsTestScene.js`; `src/game3d/balls/PoolRack.js`; `src/game3d/gameplay/OffTableController.js`; `src/game3d/gameplay/PocketController.js`; `src/game3d/physics/PhysicsWorld3D.js`; `server/game/ServerPoolSimulation.js` | One logical change. Imports resolve on HEAD. Uses the deletion that is already staged | physics and `ServerPhysics*` suites, `npm run build` |
| 3 | CP269: physics boundary test and digest tool | `src/game3d/tests/PhysicsBoundaryTest.js`, `scripts/physics-digest.mjs` | Additive. Imports resolve after #2 | that suite |
| 4 | Remove the unused legacy client wallet | ` D src/wallet/RewardManager.js`, `Transaction.js`, `TransactionManager.js`, `WalletManager.js` | Unreferenced anywhere | `npm run build` |
| 5 | **Server backend**: money rails (disabled), compliance, reconciliation, operations, environment gating, server-side multiplayer | All ` M`/`??` under `server/` (production, routes, config, game, services, wallet, payments, providers, reconciliation, audit, auth, network, operations, lifecycle, compliance, `start-development.js`, `server.js`); all ` M`/`??` under `server/tests/` (including `support/`, **excluding** `*.bak`); `database/migrations/012…033`; `scripts/run-tests.mjs`; `scripts/browser-gameplay-qa.mjs`; `scripts/preflight-production.mjs`; `scripts/{backup-database, restore-database, verify-database-backup, report-backup-retention, grant-operator-authority, cp402-host-check}.mjs`; `package.json`; `.env.example`; `DEPLOYMENT.md` | Bidirectional dependency (§3.1–3.3). This is the smallest set that resolves | **Expect** source-scan failures from §3.4 if committed before #6. See the option below |
| 6 | **Client**: lobby, tournaments, feedback, wallet panel, venue/table, mobile, CP530 waiting, CP216 adapter | All ` M`/`??` under `src/` not already in #2–#4; `vite.config.js`; `src/style.css` | Client changes and their tests | `npm test` full suite + `npm run build` must match the §4 baseline |
| 7 | **E2E harness and regression specs** | `e2e/support/testEnvironment.js`, `e2e/gameplay-shot.spec.js`, `e2e/cp309-mobile-visual`, `cp311-mobile-interaction`, `cp3131-game-over-render`, `cp344`, `cp345`, `cp346`, `cp346c`, `cp349`, `cp350` specs | Needs #5 (`browser-gameplay-qa.mjs`) and its own new exports | `E2E_GL=hardware` gameplay-shot, cp342, cp343, cp3134, cp346 |
| 8 | Checkpoint reports (docs only) | `docs/*.md` (top level only, **no** artifact directories); optionally root `CP269-*.md`, `CP327-Claude.md`, `cp530f-report.md` | Text only, no code dependencies | — |

**Option for #5 and #6.** If every commit must be green (for bisecting), **merge #5 and #6 into one integration commit**. Otherwise commit them back-to-back and label #5 "intermediate, verified at #6". A finer split of #5 into compliance, reconciliation, payouts and operations layers is possible in principle, but no import order for it has been checked and it would need per-layer clean-worktree runs. I recommend making that a follow-up checkpoint, not part of the first commit pass.

**Optional, after a decision (§6):** #9 package-lock bump; #10 diagnostic E2E specs and configs (cp286–cp301, `cp309c` config); #11 Windows evidence and analysis scripts.

**Commit command shape** (non-interactive; `-p` is not available here):

```
git add -- <exact paths from the row>
git diff --cached --stat
git commit
```

Never use `git add .` or `git add -A`: they would pick up the §6 items.

---

## 6. Must remain untouched pending clarification

| Item | Question to settle |
|---|---|
| `docs/cp3xx-{artifacts,after,baseline,clean}/` (≈ 202 MB, PNG/ZIP) | Keep outside Git, use Git LFS, or archive elsewhere? Adding them would make every clone about 200 MB larger, permanently |
| `CP434-*.txt`, `CP435-*.txt` (PowerShell transcripts) | Delete or archive privately? They may contain host details. Do not commit |
| `Design Source/` | Is this third-party material that can be redistributed? What is its licence? |
| `package-lock.json` bump | Where did it come from (`npm audit fix`?), and has `npm ci` with it been tested? |
| Diagnostic E2E specs `cp286`–`cp295`, `cp298`, `cp301-*`, `cp309c-d3d11-playwright.config.js`; `scripts/cp*-windows-*.ps1`, `cp327`/`cp330` analysis scripts | Keep as tooling, or archive? |
| Migrations 012–033, already applied anywhere | Has any persistent database applied an **earlier** version of 016, 018, 019 or 033? If so, it must be reconciled before these files become canonical (§3.3) |
| `src/game3d/ui/arenaTokens.js` | Finished (CP528) or work in progress? |
| `archive-cp517-adapter-sequence` | Keep as an archive, or delete after #6 lands? (Do not merge it) |
| Backup files: 13 `run-tests.mjs.*`, 9 `*.bak`, `.cp502-backup/`, `test-results-backup-*`, `docs/cp338-artifacts/backup`, `docs/cp342-artifacts/*.before-*` | Delete once commits #5–#7 exist? Leave on disk until then. Adding ignore patterns would mean editing `.gitignore`, which is a separate decision |
| Root reports (`CP269-*.md`, `CP327-Claude.md`, `cp530f-report.md`) | Move them into `docs/` before committing? |
| Branch name | The work goes far beyond "CP513 held placement fix". Commit here, or on a new branch? There is no `main`; the base is `master` |

---

## 7. Recommended next checkpoint

**CP534: back up the tree and make commits #1–#4.**

1. Take a full out-of-repository copy of the working tree.
2. Make commits #1–#4 from §5, verifying each in a clean `git worktree`.
3. Then dry-run #5 + #6 in a **clean worktree**: copy the exact file lists over HEAD + #1–#4, then run `npm test` and `npm run build`. This decides between one integration commit and two back-to-back commits **before** anything lands on the branch.

Answer the §6 questions first, or at least the branch-name, artifacts and migration ones.

---

## 8. Failed commands and remaining uncertainties

### Failed commands

1. `git log main --oneline -3` → `fatal: ambiguous argument 'main': unknown revision`. There is no `main` branch; `master` was used instead.
2. My first named-export check gave false positives: 981 hits, because of regex escaping in my own analysis script. I fixed it with `String.raw` and re-ran it (64 hits, all genuine or explained). No project file was involved.

Nothing else failed. All analysis scripts and outputs are in `%TEMP%\cp533\`. A throwaway `git archive HEAD` extraction in `%TEMP%\cp533\headtree` was used to check whether HEAD's imports resolve; the repository was not touched.

### Uncertainties

- **Provenance.** Checkpoint attribution relies on in-file `CPnnn` tags and timestamps, which are the author's annotations, not proof. Many files mix tens of checkpoints.
- **Import analysis is static and regex-based.** It covers relative ESM imports and named exports. It does not cover runtime `require`, string-built paths, socket event names, HTTP route contracts between client and server, or SQL column usage.
- **Source-scan coupling (§3.4)** was found with a path regex and may be incomplete.
- **Intermediate commit states have not been executed.** Only the final state ("HEAD + everything") has passing tests.
- **Hunk-level splitting** of mixed-checkpoint files was not analysed.
- **Migration history** on any real database is unknown (§3.3).
- **Classification of the 154 doc reports** is by filename range only; they were not read one by one.

---

## 9. Safety record

| Rule | Result |
|---|---|
| Existing files modified | **None** |
| New files | `docs/cp533-source-control-audit-report.md` only |
| Stage / commit / reset / stash / checkout / clean / delete / push | None |
| Staged `PhysicsTestScene.js` deletion | Preserved (`git diff --cached --stat`: 1 file, −150) |
| Required reports | Present and unmodified |
| `.env` values | Not read or printed. Secret-scan hits are masked |
| Tests / servers / money behaviour | No tests run (CP532A baseline reused). Nothing enabled |

CP534 not started.
