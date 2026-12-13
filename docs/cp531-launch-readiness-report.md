# CP531 — Remaining Gameplay and Launch Readiness Audit

**Overall status: PARTIAL.** The audit is complete and backed by fresh test runs. The project is **not launch-ready**: real-money play is blocked by design on compliance, deposits and payouts, and several gameplay rules and operational items are missing. No issues were fixed during this audit.

Date: 2026-10-09/10 · Branch `cp513-held-placement-fix` · HEAD `dbaef08`

---

## 0. Safety gate and method

| Check | Result |
|---|---|
| Branch / HEAD | `cp513-held-placement-fix` / `dbaef08` |
| `git status --short` | 374 entries before and after this audit (373 pre-existing + `cp530f-report.md`) |
| Staged | `D src/game3d/physics/PhysicsTestScene.js`, preserved |
| Reset / clean / stash / stage / commit / push | None |
| Production code, tests, config, dependencies | Not modified |
| Files created by CP531 | This report only |

**Method.** Four read-only source audits ran in parallel, one per area group. The highest-impact claims were then spot-checked by hand against source. Every automated suite was run fresh, with results in §8.

- **Classification rule:** **VERIFIED COMPLETE** needs current code **plus** a relevant test that **passed in this audit run**. Old checkpoint reports were not accepted as evidence.
- **Spot-checks:** one subagent claim was found to be **wrong**. The QA timing seams are *not* ignored in production; see §7, R6. File:line references come from the audit; only the items marked ✔ were re-checked by hand.

**Caveat on the working tree.** The money, compliance, reconciliation and operations code is largely **uncommitted**:
- untracked: `server/compliance/`, `server/operations/`, `server/reconciliation/`, `server/providers/`, migrations `012`–`033`
- 119 tracked files modified

Every "VERIFIED" below describes the **working tree**, not any committed or reviewable release.

---

## 1. Physics, aiming, spin, ball-in-hand, pockets, shot lifecycle

The server runs the client's own `GameplayScene` (Rapier + `RollingModel` + `PocketController` + `GameRules`) in Node (`server/game/ServerPoolSimulation.js:3-11,87-97`). It uses a fixed 1/60 frame with 1/480 substeps (`PhysicsConstants.js:230`) and is capped at `MAX_SIMULATION_STEPS = 3600`. Client/server parity therefore comes from **shared code**, not two engines.

| Requirement | Class | Evidence | Passing tests (this run) |
|---|---|---|---|
| Ball physics: cloth slide→roll, rolling resistance, ball/cushion restitution, CCD, frame-rate independence | **VERIFIED COMPLETE** | `PhysicsConstants.js:32-243`, `ClothContact.js`, `RollingModel.js` | ClothContactTest, ClothRollingResistanceTest, SlowRollTerminationTest, CushionRestitutionTest, RenderCadenceIndependenceTest, PhysicsBoundaryTest |
| Client local replay vs server *before* the final snap | **IMPLEMENTED, NOT VERIFIED** | `GameplayScene.js:776-836` snaps to server state at rest; TwoClientSyncTest's "position error = 0" is measured **after** the snap | — |
| Physics realism beyond the basics: squirt, swerve, massé, throw, cushion-english | **MISSING** | No model; side spin relies on Rapier's default friction | — |
| Cue aiming: aim line, ghost ball, power, mouse and touch | **VERIFIED COMPLETE** | `AimController3D.js:47-101`, `InputController3D.js:37-82`, `ShotController3D.js:95,160-178` | TouchAimTest; e2e `gameplay-shot` ✅, `cp311-mobile-interaction` ✅ (real touch shot) |
| Ghost-ball prediction vs actual physics outcome | **IMPLEMENTED, NOT VERIFIED** | Analytic prediction; no test compares it with Rapier | — |
| Spin/english applied server-side | **VERIFIED COMPLETE** | `CueStrike.js`; `ServerPoolSimulation.js:170-171`; `PoolMatchState.validateShot` → `INVALID_ENGLISH` (`:592-626`) | ServerEnglishAuthorityTest, CueStrikeTest, EnglishInputTest; e2e `cp342` ✅ |
| Ball-in-hand placement validity, server-validated | **VERIFIED COMPLETE** | `PoolMatchState.js:1077-1137` → `BallInHandController.canPlaceCueBall` (`:127-228`); shot refused while placement pending (`:525-530`) | PlayAuthorityTest §K, CueBallPlacementNetworkTest; e2e `cp343` ✅, `cp345` ✅ |
| Kitchen / behind-the-head-string after a break scratch | **MISSING** ✔ | Grep finds no kitchen or head-string rule in `src/game3d/game` or `server/game`; the cue ball may go anywhere after any foul | — |
| Pockets: 6 sensors, 12 mitred jaws, detection at all speeds, pocket identity | **VERIFIED COMPLETE** | `PoolTable.js:247-560`, `PocketController.js` | PocketGeometryTest, CushionJawPhysicsTest, PocketDetectionSamplingTest, PocketIdentityTest, CalledPocketAuthorityTest |
| 8-ball rules: open table, group assignment, fouls (scratch, wrong ball first, no rail, off-table), losing on the 8, called pocket for the 8, 8 on the break re-racks | **VERIFIED COMPLETE** (server-authoritative) | `GameRules.js:531-849` | GameRulesCharacterizationTest, CalledPocketRulesTest, RerackRulesTest, OffTableRulesTest, AuthoritativeRulesTest, CalledPocketAuthorityTest |
| Legal-break rule (4 balls to a rail), opponent's option on an illegal break, three-foul rule | **MISSING** | GameRulesCharacterizationTest 2.17 **asserts the legal-break rule is absent** | — |
| Shot lifecycle: submit → validate (turn, dup id, stale, in-progress) → resolve → broadcast → replay → reconcile; late rejection | **VERIFIED COMPLETE** | `server.js:2558`; `PoolMatchState.validateShot` `:395-695`; `GameplayScene.js:605-771` | ShotReplayGuardTest, ShotIdentityTest, ShotFailureContainmentTest, TwoClientSyncTest, ClientShotDedupTest, StalePendingShotTest, MidShotReconciliationTest, StalledReplayFallbackTest; e2e `gameplay-sync` ✅ |

**Notes**
- The rules tests mostly feed `GameRules` synthetic shot records. Only a few scenarios go through real server physics end to end.
- Rapier is pinned only by a caret range (`@dimforge/rapier3d-compat ^0.20.0`). A minor-version bump could move client and server apart only if they ever install different versions.

---

## 2. Multiplayer: sync, reconnect, turn ownership, completion

| Requirement | Class | Evidence | Passing tests (this run) |
|---|---|---|---|
| Matchmaking, DB-backed with escrow lock | **VERIFIED COMPLETE** | `server.js:2240-2260`, cancel `:2445`; `MatchmakingService.js:132` (FOR UPDATE SKIP LOCKED) | ConcurrentJoinTest, CancelWaitingMatchTest, MatchmakingErrorPayloadTest; e2e `matchmaking` ✅, `two-player-match` ✅ |
| Authoritative state sync (`pool:shotResult` / `pool:syncState` / `pool:gameOver`) | **VERIFIED COMPLETE** | `server.js:2907-2934,3253`; `PoolNetworkAdapter.js:31-36` | PlaySocketIntegrationTest; e2e `gameplay-sync` ✅, `gameplay-shot` ✅, `cp343` ✅ |
| Turn ownership: out-of-turn, stale and in-progress shots rejected; identity from the socket | **VERIFIED COMPLETE** | `PoolMatchState.js:400-421,519,1082-1096` | PlayAuthorityTest, PlaySocketIntegrationTest, TwoClientSyncTest 5a-5c |
| Reconnect with server alive (rehydration) | **VERIFIED COMPLETE** | `rehydratePlayingMatch` `server.js:1959-2060` | PlayingRehydrationTest, DisconnectOwnershipTest; e2e `cp344` ✅, `cp345` ✅ |
| Network blip reconnect *without* page reload, in browser | **IMPLEMENTED, NOT VERIFIED** | Socket.IO auto-reconnect plus the same rehydration path | No browser spec; cp344/cp345 reload the page |
| Reconnect after server restart | **PARTIAL** (by design) | Live boards are never rebuilt (`server.js:173-213`). Stranded matches are voided and both stakes refunded after 30 min (`MatchAbandonmentService.js:208,588,627`) | StrandedMatchTest, ShutdownPresenceBarrierTest, TournamentRestartRecoveryE2ETest; no browser test |
| Disconnect grace (90 s) → abandonment forfeit; idle turn (30 s) / first turn (90 s) forfeit | **VERIFIED COMPLETE** | `MatchAbandonmentService.js:123,170,860,1055`; `PlayerDisconnectGrace.js` | MatchAbandonmentServiceTest, PlayerDisconnectGraceTest, TurnTimeoutTest, AbandonmentSocketIntegrationTest, DoubleAbandonmentTest, MatchAbandonmentReaperTest; e2e `gameplay-timeout` ✅ (2 tests), `cp346` ✅* |
| Match completion / game over / settlement refuses non-PLAYING | **VERIFIED COMPLETE** | `settlePaidMatch` `server.js:815-907`; `MatchSettlementService` FOR UPDATE | SettlementStatusGuardTest, PoolLifecycleTest; e2e `cp3134` ✅, `cp346c` ✅*, `cp349` ✅*, `cp350` ✅* |
| Full natural game to an 8-ball win in browser | **IMPLEMENTED, NOT VERIFIED** | `cp3134` reaches game over through the `pool:testStageRack` hook (`server.js:3019`); `cp3131` is offline | — |
| Online rematch | **MISSING** (deliberately disabled) | `PoolMatchState.canRematch` `:1247-1284` refuses every paid match, and every server match is paid | RematchAuthorityTest (asserts the refusal) |
| Multi-instance / horizontal scale | **MISSING** | No Socket.IO adapter; `poolGames`, grace timers, `onlinePlayers` and the reaper are all in-process (`server.js:170-230`); the code states it is single-instance | — |

\* `cp346`, `cp346c`, `cp349` and `cp350` **require** `POOL_DISCONNECT_GRACE_MS=3000`, a spec-mandated QA seam that shortens the 90 s grace in the scratch test server. Without it they refuse to start: all four failed their precondition assertion in ~20 s. With it, all four passed. This is the only deviation from the verified CP530F setup.

---

## 3. USDT wallet, escrow, settlement, refunds, dev-money endpoints

| Requirement | Class | Evidence | Passing tests (this run) |
|---|---|---|---|
| Balance model: BIGINT micro-USDT, CHECK ≥ 0, allowlisted stakes | **VERIFIED COMPLETE** | `002_money_tables.sql:141-148`; `server/config/stakes.js` | WalletLedgerHardeningTest, EntryFeeTest |
| Escrow lock on join | **VERIFIED COMPLETE** | `MatchmakingService.js:76,132,185`; `WalletService.lockFunds` `:463-488`; UNIQUE(match_id,user_id) | ConcurrentJoinTest, EntryFeeTest |
| Settlement to winner | **VERIFIED COMPLETE** | `MatchSettlementService.settleMatch` `:63`, FOR UPDATE `:100,468,557`; winner credited the full pot | SettlementStatusGuardTest, PoolLifecycleTest; e2e `cp350` ✅* (exact money amounts) |
| Platform fee / rake (revenue) | **MISSING** ✔ | No rake or fee logic in settlement; the winner receives 100% of `totalPot` | — |
| Refunds: cancel-waiting, void, abandonment, stranded | **VERIFIED COMPLETE** | `MatchVoidService.js:124,166`; `MatchAbandonmentService.js:627,860,1055` | CancelWaitingMatchTest, DoubleAbandonmentTest, StrandedMatchTest, WaitingMatchReaperTest, TurnTimeoutTest |
| Idempotency / concurrency | **VERIFIED COMPLETE** | FOR UPDATE re-reads; UNIQUE idempotency keys (`011:204`, `008:248`) | PaymentConcurrencyTest, DepositIdempotencyTest, IngestionIdempotencyBoundaryTest, DuplicatePathPoolSafetyTest |
| Ledger integrity (`wallet_transactions`) | **PARTIAL** | No CHECK, UNIQUE or FK (`002:163-169`); `locked_balance` is not ledgered; `LedgerReconciliation.js` is not imported at runtime | WalletCreditTransactionTest |
| Deposits | **BLOCKED** ✔ | `DEPOSIT_RAIL_IMPLEMENTED = false` (`server/config/deposits.js:73`); `SUPPORTED_DEPOSIT_NETWORKS = []` (`:96`); production intent returns 503, webhook returns 404. A NowPayments adapter exists but lists `UNVERIFIED_PROVIDER_FACTS` | PaymentEventIngestionTest, PaymentCreditProcessorTest, NowPaymentsAdapter*/Webhook* tests, DepositSafetyGateTest |
| Withdrawals / payouts | **BLOCKED** ✔ | `WITHDRAWAL_SEND_IMPLEMENTED = false` (`config/payments.js:141`); `NullPayoutProvider` throws `PAYOUT_PROVIDER_NOT_IMPLEMENTED`; production create returns 503 | WithdrawalSafetyGateTest, WithdrawalServiceTest, WithdrawalCancelTest, WithdrawalRouteTest |
| Reconciliation | **IMPLEMENTED, NOT VERIFIED** (end to end) | `server/reconciliation/*`; `ALERT_TRANSPORT = "NOT_CONFIGURED"` | Reconciliation*Test (unit/PG) |
| Dev-money endpoints hidden in production (404) | **VERIFIED COMPLETE** | `devOnly` runs before `authenticate` (`wallet.routes.js:220,269,318,432,538`; `match.routes.js:101,402`); `start-production.js` arms `NODE_ENV=production` unconditionally | ProductionGateTest (child process, every money route returns 404), ProductionSecurityGateTest, DevMoneyEndpointAuthTest, WalletApiSecurityTest |
| Backstop if started unarmed against a production DB | **PARTIAL** ✔ | `describeMoneyDatabasePosture` refuses only when `DB_NAME` ∈ `["pool_platform"]` (`environment.js:165,206-234`). `npm run server` against a differently named production database exposes mint endpoints with only a warning banner | — |

---

## 4. Tournaments and rooms

| Requirement | Class | Evidence | Passing tests (this run) |
|---|---|---|---|
| Tournament creation | **PARTIAL** | `TournamentService.create` (`:1921`) has **no route and no production caller**. There is no admin or player way to create one | Used only by tests |
| List / detail / my-match / register (escrow lock, capacity, duplicates, balance) | **VERIFIED COMPLETE** | `tournament.routes.js:137,182,237,311,383`; `register` `TournamentService.js:178`; compliance gate `:404` | TournamentApiSecurityTest, TournamentEscrowSecurityTest (partial†), TournamentPostgresIntegrationTest |
| Unregister / leave | **MISSING** | No route | — |
| Auto-start, bracket, advancement | **VERIFIED COMPLETE** | `start()` `:524` (row lock + unique index); `recordMatchResult` `:747`; `canPlayMatch` `:1001` | TournamentAutoStartTest, TournamentPlayabilityTest, TournamentMatchE2ETest, TournamentReconnectE2ETest; TournamentLifecycleTest / TournamentLiveLifecycleTest (partial†) |
| Prize payout / finalize, with recovery reaper | **VERIFIED COMPLETE** | `finalize()` `:1111`, exact-split check `:1264-1277`, multi-escrow cursor `:1311-1400`; `reapUnfinalisedTournaments` `:1850` | TournamentE2ESmokeTest, TournamentFinalisationRecoveryE2ETest, TournamentRestartRecoveryE2ETest, WalletLedgerHardeningTest, TournamentPrizesTest |
| Cancellation and refunds | **IMPLEMENTED, NOT VERIFIED** (dedicated) | `cancel()` `:1533`, only called by `reapExpiredTournaments` `:1725`; no operator or user cancel route | Indirect coverage only |
| Tournament flow in browser | **MISSING** (coverage) | No Playwright spec | Node UI tests only (TournamentUiTest, TournamentOverlayTest, TournamentJoinDialogTest, TournamentResultViewTest) |
| Private rooms / room codes / invites | **MISSING** | The server room system was removed (`server.js:2246,3793-3800`). Dead client stubs remain: `src/friends/PrivateRoomManager.js`, `src/network/RoomManager.js`, `src/server/rooms.js`; unused `invitations` at `server.js:171` | — |

† Three tournament suites exit 2 **by design**. Their live-DB sections print `SKIP … needs seeded fixtures - see the manual plan` (67 assertions in total). PostgreSQL was reachable, so these sections are manual-plan only, and that part of the coverage is not automated.

---

## 5. Mobile, lobby, HUD, results, venue progression

| Requirement | Class | Evidence | Passing tests (this run) |
|---|---|---|---|
| Mobile viewport, orientation, safe-area, breakpoints | **VERIFIED COMPLETE** (on GPU) | `index.html:16-17`; `style.css:31-36`; `viewport.js:54,134,162`; `Pool3D.js:115-150`; portrait handled by the camera (`GameplayCamera.js:160,203`) | OrientationPipelineTest, OrientationResizeTest, MobileSafetyTest, MobileControlSafetyTest, MobileGameplayHUDTest; e2e `cp309-mobile-visual` ✅ (5 tests: 375×667, 390×844, 430×932, venue sweeps) |
| Mobile touch aiming and touch shot to the server | **VERIFIED COMPLETE** (on GPU) | `InputController3D.js:56,78-84,120-132,230-235` | TouchAimTest; e2e `cp311-mobile-interaction` ✅ (4 tests) |
| Orientation change mid-match, in browser | **IMPLEMENTED, NOT VERIFIED** | Resize listeners exist | No spec rotates during a match |
| Mobile specs under the default SwiftShader config | **BLOCKED** (by design) | cp309 and cp311 **assert the renderer is D3D11, not SwiftShader** (cp309 `:995-1005`, cp311 `:580-585`); they pass only with `E2E_GL=hardware` | — |
| Lobby (desktop) | **VERIFIED COMPLETE** | `LobbyView.js` (affordability lock `:1437-1441`, venue tint `:1213-1228`) | LobbyViewTest, LobbyRoomsTest, MatchmakingFlowTest; e2e `authenticated-lobby` ✅, `matchmaking` ✅ |
| HUD (turn, clock, fouls, ball-in-hand, seat) | **VERIFIED COMPLETE** | `HudModel.js:80,272,361`; `GameplayHUD.js` | LocalSeatIdentityTest, TurnClockHudTest, WaitingHudTest, MobileGameplayHUDTest; e2e `gameplay-timeout` ✅, `cp343` ✅ |
| Results / game-over card (networked) | **VERIFIED COMPLETE** (with staged rack) | `MatchResultView.js:259-667`; `GameplayHUD._renderGameOver` | MatchResultViewTest, GameOverSettlementTest; e2e `cp3134` ✅, `cp3131` ✅ (offline, 3 tests), `cp349` ✅*, `cp350` ✅* |
| Settlement-pending card state, in browser | **IMPLEMENTED, NOT VERIFIED** | `MatchResultView.js:250,408` | Node only |
| Return-to-lobby / "play again" after the result | **IMPLEMENTED, NOT VERIFIED** | — | No spec reads it |
| Venue chosen by stake tier (5 tiers → 5 environments) | **VERIFIED COMPLETE** (mapping) | `StakeConfig.js:81-121`; `environmentForEntryFee` `TableEnvironmentConfig.js:562-573`; applied from the server fee (`main3d.js:230-233`) | TableEnvironmentConfigTest, StakeConfigTest, VenueDecorTest |
| Venue shown in a real CLUB+ match, in browser | **IMPLEMENTED, NOT VERIFIED** | cp309 calls `pool.applyEnvironment(id)` directly (`:1120-1132`) | — |
| Venue **progression / unlocking** | **MISSING** | "Locked" only means the player cannot afford the fee (`StakeConfig.js:278-279`). Rank and XP are cosmetic (`RankManager.js:21`); ProgressionTest covers badges only | — |
| Wallet UI (deposit / withdraw panel) in browser | **IMPLEMENTED, NOT VERIFIED** | `WalletPanel.js` | WalletPanelTest (Node only); e2e funds wallets through the DB |
| Called-pocket UI in browser | **IMPLEMENTED, NOT VERIFIED** | `PocketCallUI` | Node only |

---

## 6. Automated tests, build, browser coverage

| Item | Class | Evidence |
|---|---|---|
| Node suite (`npm test`) | **VERIFIED COMPLETE** | **236 suites: 233 passed, 0 failed, 3 partial (by design †), 0 skipped; 24,919 assertions passed, 0 failed, 67 skipped**; 957 s; exit 0 |
| Production build (`npm run build`) | **VERIFIED COMPLETE** | Exit 0, built in 1.89 s. Only warning: chunks over 500 kB (`vendor-rapier` 2.85 MB, `vendor-three` 568 kB) |
| E2E serves the build output | **N/A** | Playwright serves the **Vite dev server**, not `dist/`. No browser test exercises the production bundle |
| Acceptance browser specs | **VERIFIED COMPLETE** (on GPU) | **25 of 25 acceptance/QA specs passed** in this audit (§8) |
| E2E under the default SwiftShader config | **PARTIAL** | cp342 cannot meet its deadlines on SwiftShader on this host (CP530F); cp309 and cp311 refuse SwiftShader outright |
| E2E needs PostgreSQL | Noted | `e2e/support/testEnvironment.js:930-936` refuses to run without it; not skipped |
| Diagnostic specs in the default run | Noted | 12 measurement specs (cp286–cp298, cp301 "TEMPORARY. Delete after the run") are picked up by a bare `npx playwright test` and add long wall-clock time. They were not run here |
| Browser coverage gaps | **MISSING** | Natural full game to an 8-ball win; tournament UI; wallet UI; venue per stake in a real match; rematch / return-to-lobby; mid-match rotation; reconnect without reload; called-pocket UI; settlement-pending state; production bundle |

---

## 7. Production-launch blockers

| # | Blocker | Class | Evidence |
|---|---|---|---|
| R1 | **Legal / compliance:** no licence or jurisdiction decision; no KYC, age, geo or AML vendor | **BLOCKED** (external, legal) ✔ | `COMPLIANCE_POLICY_CONFIGURED = false` (`ComplianceModel.js:202`); `loadComplianceRecord` always returns `null` (`EligibilityService.js:226-233`); `evaluateRealMoneyEligibility` refuses everyone (`:105-115`). Enforced on matchmaking, tournaments, deposits and withdrawals. `ComplianceModel.js:11-15`: nothing has had legal review. E2E paid play works only through a test-process override ("COMPLIANCE POLICY=TEST OVERRIDE, THIS PROCESS ONLY") |
| R2 | **No money rails:** deposits disabled, payouts not implemented | **BLOCKED** (provider) ✔ | §3 |
| R3 | **Uncommitted code:** money, compliance and reconciliation code and migrations 012–033 untracked; 119 files modified | **PARTIAL** | `git status` |
| R4 | **Single-instance only:** no Socket.IO adapter; in-memory game state, timers and reapers | **MISSING** | §2 |
| R5 | **No revenue mechanism** (no rake) | **MISSING** ✔ | §3 |
| R6 | **QA timing seams are honored in production.** `POOL_DISCONNECT_GRACE_MS` and `POOL_TURN_TIMEOUT_MS` are read with **no `NODE_ENV` check** (`server.js:1450-1480`, `:1569-1600`); they only log a warning, and preflight does not check them. A stray env var could shorten forfeit windows on real-money matches. *The multiplayer subagent wrongly reported these as ignored outside tests.* | **PARTIAL** ✔ | Hand-verified in this audit |
| R7 | **Dev-endpoint backstop keyed on the database name** (`pool_platform` only) | **PARTIAL** ✔ | §3 |
| R8 | **Ledger integrity:** unconstrained `wallet_transactions`; locked funds not ledgered; reconciliation not wired | **PARTIAL** | §3 |
| R9 | **Alerting and backups:** alerts go to the console only (`ALERT_TRANSPORT = "NOT_CONFIGURED"`); `startBackupScheduler` is never called ✔ | **PARTIAL** | `server/operations/BackupScheduler.js:137` has no callers; DEPLOYMENT.md lists backups as manual |
| R10 | **Rate limiting:** `/api/auth` only, in-process Map; no limits on wallet or socket actions | **PARTIAL** | `middleware/rateLimit.js:36-100` |
| R11 | **Boot misconfiguration only warns:** empty `ALLOWED_ORIGINS`, missing `TRUST_PROXY`; no JWT-secret strength check | **PARTIAL** | `server.js:4867,4894`; `config/auth.js` |
| R12 | **Documentation drift:** DEPLOYMENT.md says deposits still work in production and that there is no destination column; the code says otherwise | **PARTIAL** | DEPLOYMENT.md:208-229 vs `deposits.js`, migration 013 |
| R13 | **Server CPU per shot:** up to 3600 frames × 8 substeps run synchronously on the event loop | **IMPLEMENTED, NOT VERIFIED** (load) | `ServerPoolSimulation.js:56,212-248`; no load test |
| R14 | **Missing 8-ball rules:** kitchen after a break scratch, legal break, three-foul rule | **MISSING** | §1 |

Security items already in good shape:
- JWT secrets required at boot.
- httpOnly + Secure refresh cookie, with CSRF on refresh and logout.
- CORS allowlist.
- CSP `default-src 'none'` + HSTS.
- `/healthz` and `/readyz`.
- Dev-money routes return 404 in armed production.

Tests: AuthCookieSecurityTest, SecurityHardeningTest, DeploymentConfigTest, DeploymentReadinessTest, ProductionGateTest.

**Passing automated tests do not establish commercial or legal readiness.** R1 and R2 need external decisions and providers that no test can stand in for.

---

## 8. Test evidence from this audit run

The browser runs used `E2E_GL=hardware`, sweeps ON, default Playwright timeouts, `--workers=1`, and one spec at a time.

| Spec | Result | Time |
|---|---|---|
| smoke | ✅ 1 passed | 19.6 s |
| authenticated-lobby | ✅ 1 passed | 22.6 s |
| matchmaking | ✅ 1 passed | 23.0 s |
| two-player-match | ✅ 1 passed | 25.3 s |
| gameplay-shot (CP530F) | ✅ 1 passed | 34.8 s |
| gameplay-sync | ✅ 1 passed | 34.5 s |
| gameplay-timeout | ✅ 2 passed | 2.3 min |
| cp342-four-shot-english (CP530F) | ✅ 1 passed | 45.0 s |
| cp343-consecutive-turn-state (CP530F) | ✅ 1 passed | 44.9 s |
| cp344-active-match-reconnect | ✅ 1 passed | 35.6 s |
| cp345-ball-in-hand-reconnect | ✅ 1 passed | 40.1 s |
| cp3134-networked-game-over (CP530F) | ✅ 1 passed | 31.5 s |
| cp3131-game-over-render | ✅ 3 passed | 1.4 min |
| cp290-render-isolation (CP530F) | ✅ 1 passed | 52.4 s |
| cp309-mobile-visual | ✅ 5 passed | 41.8 s |
| cp311-mobile-interaction | ✅ 4 passed | 38.0 s |
| cp346-disconnect-abandonment | ❌ precondition, then ✅ with `POOL_DISCONNECT_GRACE_MS=3000` | 1.0 min |
| cp346c-post-terminal-reconnect | ❌ precondition, then ✅ with seam | 34.7 s |
| cp349-terminal-client-sync | ❌ precondition, then ✅ with seam | 41.7 s |
| cp350-terminal-lifecycle-matrix | ❌ precondition, then ✅ with seam | 39.8 s |

CP530F runs are from 2026-10-09 on the same HEAD and working tree. Diagnostic specs cp286–cp298 and cp301 were not run (measurement only).

---

## 9. Highest-risk blockers

1. **R1 Compliance (BLOCKED, external).** Real-money play is impossible by design until there is a legal decision, licensing and KYC/geo/age providers.
2. **R2 Money rails (BLOCKED, external).** Users cannot deposit or withdraw USDT.
3. **R3 Uncommitted code.** The money and compliance subsystems are not in version control, so nothing can be reviewed, reproduced or rolled back.
4. **R6 + R7 Production misconfiguration exposure.** QA timing seams are live in production, and the dev-mint backstop is keyed on the database name. Each is a single env-var or start-command mistake away from mis-forfeiting or minting real money.
5. **R4 Single instance.** No failover; a crash loses live games (refund after 30 min).
6. **R8 + R9 Money observability.** Weak ledger constraints, no wired reconciliation, no alert transport, no scheduled backups.

## 10. Recommended implementation order

1. **Commit the working tree** in reviewable slices (money, compliance, reconciliation, operations, migrations, tests), including the staged `PhysicsTestScene.js` deletion. Nothing else is auditable until this is done.
2. **Production hardening (code-only, low risk):**
   - Refuse `POOL_*` timing seams when `NODE_ENV=production` (R6).
   - Make the dev-endpoint backstop independent of the database name (R7).
   - Make boot fail on empty `ALLOWED_ORIGINS`, missing `TRUST_PROXY` and weak JWT secrets (R11).
   - Add preflight checks for all of these.
3. **Ledger integrity (R8):** constraints on `wallet_transactions`, ledger the locked funds, wire `LedgerReconciliation` into a scheduled job.
4. **Operations (R9, R10):** wire `startBackupScheduler`; configure a real alert transport; add rate limits on wallet and socket actions.
5. **Business decision on rake (R5)**, then implement it in `MatchSettlementService` with exact-sum tests.
6. **Gameplay rules (R14):** kitchen after a break scratch, legal break, three-foul rule. Each changes match outcomes, so each needs `GameRules` and server-authority tests.
7. **Missing product flows:** tournament creation and admin cancel routes, unregister, and private rooms if wanted (the dead stubs should be removed or rebuilt).
8. **Browser coverage:**
   - a natural full game to an 8-ball win (no staged rack)
   - a tournament flow
   - the wallet UI
   - venue per stake in a real match
   - reconnect without reload
   - running against `vite preview` / `dist/`
9. **Scale (R4, R13):** Socket.IO adapter and moving shared state out of process; a load test of server-side shot simulation.
10. **External, in parallel from day one:** legal and licensing (R1), payment provider verification and payout provider integration (R2).

---

## 11. Verification commands

Node suite and build:

```powershell
Set-Location D:\Projects\8ball-web
npm test          # expect: 236 suites, 0 failed, 3 partial (manual-plan tournament sections)
npm run build     # expect: exit 0 (chunk-size warning only)
```

Browser acceptance (verified CP530F setup):

```powershell
Set-Location D:\Projects\8ball-web
$env:E2E_GL = "hardware"
$env:E2E_NO_SWEEPS = $null
$env:POOL_DISCONNECT_GRACE_MS = $null

$specs = @(
  "smoke","authenticated-lobby","matchmaking","two-player-match",
  "gameplay-shot","gameplay-sync","gameplay-timeout",
  "cp342-four-shot-english","cp343-consecutive-turn-state",
  "cp344-active-match-reconnect","cp345-ball-in-hand-reconnect",
  "cp3134-networked-game-over","cp3131-game-over-render",
  "cp290-render-isolation","cp309-mobile-visual","cp311-mobile-interaction"
)
foreach ($s in $specs) {
  npx playwright test "e2e/$s.spec.js" --workers=1 --trace off
  if ($LASTEXITCODE -ne 0) { Write-Host "FAILED: $s (exit $LASTEXITCODE)"; break }
}
```

Disconnect/terminal specs (they require the test-only grace seam):

```powershell
$env:E2E_GL = "hardware"
$env:POOL_DISCONNECT_GRACE_MS = "3000"   # scratch test server only; never in production
foreach ($s in @("cp346-disconnect-abandonment","cp346c-post-terminal-reconnect",
                 "cp349-terminal-client-sync","cp350-terminal-lifecycle-matrix")) {
  npx playwright test "e2e/$s.spec.js" --workers=1 --trace off
  if ($LASTEXITCODE -ne 0) { Write-Host "FAILED: $s (exit $LASTEXITCODE)"; break }
}
$env:POOL_DISCONNECT_GRACE_MS = $null
```

Re-check the key source facts:

```powershell
git grep -n "COMPLIANCE_POLICY_CONFIGURED = \|DEPOSIT_RAIL_IMPLEMENTED = \|WITHDRAWAL_SEND_IMPLEMENTED = " -- server
git grep -n "PRODUCTION_DATABASE_NAMES = " -- server/config/environment.js
git grep -n "startBackupScheduler" -- server scripts
```

The last two `git grep` commands only search tracked files. Use `Select-String` (or ripgrep) for the untracked `server/compliance/`, `server/operations/` and `server/config/deposits.js`.

---

## 12. Files created or modified by CP531

- **Created:** `docs/cp531-launch-readiness-report.md` (this file)
- **Modified:** none

Logs from this run are outside the repository in `%TEMP%\cp531-logs\`. CP532 was not started.
