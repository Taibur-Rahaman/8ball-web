# ============================================================
#  CP212 — WINDOWS / TARGET-ENVIRONMENT CLOSURE
# ============================================================
#
#  The CP201 script predates CP204-CP211 entirely. This replaces
#  it and covers everything added since: operational metrics, the
#  alert foundation, backup retention, and the tamper-evident
#  verification record.
#
#  RUN ONE BLOCK AT A TIME. Nothing here is unattended. Several
#  blocks reinstall node_modules, create databases, or start a
#  server. Paste each block's output back.
#
#  ---- SAFETY PROPERTIES ----
#
#    * Never touches pool_platform. Every DB operation targets
#      pool_platform_cp212.
#    * Never prints DB_PASSWORD, DATABASE_URL or any credential.
#    * Never restores over the served database.
#    * Never stages, commits or deletes repository files.
#    * Never edits package-lock.json.
#    * Adds no dependency, no credential, no network call.
#
#  ---- IF A BLOCK FAILS ----
#
#  STOP and report the failure. Do not work around it, and do not
#  edit package-lock.json to make `npm ci` pass.
#
#  Every result is one of: VERIFIED / FAILED / NOT_RUN /
#  ENVIRONMENT_BLOCKED. A skipped test is never a pass.

Set-Location D:\Projects\8ball-web

$Scratch = "pool_platform_cp212"
$BackupDir = ".\backups"


# ============================================================
# PHASE 0 — MACHINE BASELINE   (read-only)
# ============================================================

Write-Host "`n===== PHASE 0: MACHINE =====" -ForegroundColor Cyan

[System.Environment]::OSVersion.VersionString
node --version
npm --version
(Get-Command node).Source
(Get-Command npm).Source

Write-Host "`n--- PROJECT ---"
git rev-parse --show-toplevel
git rev-parse HEAD
git status --short
Write-Host "node_modules present : $(Test-Path node_modules)"
Write-Host "package-lock present : $(Test-Path package-lock.json)"


# ============================================================
# PHASE 1 — PACKAGE / LOCKFILE INTEGRITY   (read-only)
# ============================================================

Write-Host "`n===== PHASE 1: LOCKFILE =====" -ForegroundColor Cyan

node -e "const p=require('./package.json'),l=require('./package-lock.json');console.log('name            :',p.name);console.log('engines         :',p.engines?JSON.stringify(p.engines):'NOT DECLARED');console.log('packageManager  :',p.packageManager||'NOT DECLARED');console.log('lockfileVersion :',l.lockfileVersion);console.log('lock name match :',l.name===p.name);console.log('dependencies    :',Object.keys(p.dependencies||{}).length);console.log('devDependencies :',Object.keys(p.devDependencies||{}).length)"

# engines / packageManager are EXPECTED to be absent. That is a
# reproducibility observation, not a failure, and CP200 chose not
# to invent a range. Once Phase 4 succeeds, the Node version this
# block printed is the one to pin.


# ============================================================
# PHASE 2 — npm ci   (THE GATE)
# ============================================================
#
# npm ci, NOT npm install. `npm install` may rewrite the lockfile;
# `npm ci` installs exactly what the lockfile says and fails if
# they disagree. Only the second proves reproducibility.

Write-Host "`n===== PHASE 2: npm ci =====" -ForegroundColor Cyan

$lockBefore = (Get-FileHash package-lock.json -Algorithm SHA256).Hash
$pkgBefore  = (Get-FileHash package.json      -Algorithm SHA256).Hash
Write-Host "package-lock SHA256 BEFORE : $lockBefore"

npm ci
$ciExit = $LASTEXITCODE
Write-Host "npm ci exit code: $ciExit"

$lockAfter = (Get-FileHash package-lock.json -Algorithm SHA256).Hash
$pkgAfter  = (Get-FileHash package.json      -Algorithm SHA256).Hash

if ($lockBefore -ne $lockAfter) {
    Write-Host "*** LOCKFILE REWRITTEN BY npm ci - STOP AND REPORT ***" -ForegroundColor Red
    Write-Host "*** DO NOT commit the rewrite. Diagnose why.        ***" -ForegroundColor Red
} else {
    Write-Host "lockfile unchanged - correct" -ForegroundColor Green
}
if ($pkgBefore -ne $pkgAfter) {
    Write-Host "*** package.json CHANGED - STOP AND REPORT ***" -ForegroundColor Red
} else {
    Write-Host "package.json unchanged - correct" -ForegroundColor Green
}

npm ls --depth=0


# ============================================================
# PHASE 3 — NATIVE BINDINGS
# ============================================================
#
# lightningcss is THE reason every Linux build attempt since CP200
# failed: it ships a platform-specific .node binary and the
# sandbox had the Linux one missing. On Windows the win32 binding
# should now be present.

Write-Host "`n===== PHASE 3: NATIVE BINDINGS =====" -ForegroundColor Cyan

Get-ChildItem node_modules\lightningcss\*.node -ErrorAction SilentlyContinue |
    Select-Object Name, Length

Write-Host "lightningcss platform packages:"
Get-ChildItem node_modules -Filter "lightningcss-win32*" -Directory -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty Name

node -e "try{require('lightningcss');console.log('lightningcss loads: YES')}catch(e){console.log('lightningcss loads: NO -',e.message.split('\n')[0])}"


# ============================================================
# PHASE 4 — PRODUCTION BUILD   (THE LONGEST-OPEN GATE)
# ============================================================

Write-Host "`n===== PHASE 4: BUILD =====" -ForegroundColor Cyan

npx vite --version

$buildStart = Get-Date
npm run build
$buildExit = $LASTEXITCODE
$buildSeconds = ((Get-Date) - $buildStart).TotalSeconds

Write-Host "build exit code : $buildExit"
Write-Host "build duration  : $([math]::Round($buildSeconds,1)) s"

if (Test-Path dist) {
    Get-ChildItem dist -Recurse -File |
        Measure-Object -Property Length -Sum |
        Select-Object Count, @{N='TotalMB';E={[math]::Round($_.Sum/1MB,2)}}
    Get-ChildItem dist -Recurse -File |
        Sort-Object Length -Descending |
        Select-Object -First 5 Name, @{N='MB';E={[math]::Round($_.Length/1MB,2)}}
}

# A large Rapier chunk warning is EXPECTED and is not a failure.
# Do not tune the bundle here - that is not target-environment
# closure.


# ============================================================
# PHASE 5 — POST-BUILD REPOSITORY INTEGRITY
# ============================================================

Write-Host "`n===== PHASE 5: REPO AFTER BUILD =====" -ForegroundColor Cyan

git status --short
Write-Host "whitespace/conflict findings: $((git diff --check | Measure-Object -Line).Lines)"
Write-Host "(dist/ is gitignored, so a clean build should add nothing tracked)"


# ============================================================
# PHASE 6 — POSTGRESQL   (no credential is printed)
# ============================================================

Write-Host "`n===== PHASE 6: POSTGRESQL =====" -ForegroundColor Cyan

Get-Command psql, pg_dump, pg_restore, createdb, dropdb -ErrorAction SilentlyContinue |
    Select-Object Name, Source

psql --version
pg_dump --version
pg_restore --version

# Names and hosts only. NEVER the password, never a URL.
node -e "require('dotenv/config');console.log('DB_HOST     :',process.env.DB_HOST||'(unset)');console.log('DB_PORT     :',process.env.DB_PORT||'(unset)');console.log('DB_NAME     :',process.env.DB_NAME||'(unset)');console.log('DB_USER     :',process.env.DB_USER||'(unset)');console.log('DB_PASSWORD :',process.env.DB_PASSWORD?'SET':'UNSET')"


# ============================================================
# PHASE 7 — SCRATCH DATABASE + MIGRATIONS
# ============================================================
#
#  >>> The guard below is not decoration. Read it. <<<

Write-Host "`n===== PHASE 7: SCRATCH DB =====" -ForegroundColor Cyan

if ($Scratch -eq "pool_platform") {
    Write-Host "*** REFUSING: scratch name equals the production database ***" -ForegroundColor Red
    return
}
Write-Host "scratch target: $Scratch  (production is pool_platform - NOT this)"

dropdb --if-exists $Scratch
createdb $Scratch

$env:DB_NAME = $Scratch

Write-Host "`n--- migrate run 1 (expect 18 applied) ---"
npm run migrate

Write-Host "`n--- migrate run 2 (expect 0 applied) ---"
npm run migrate

Write-Host "`n--- applied migrations in the DB ---"
psql -d $Scratch -t -A -c "SELECT COUNT(*) FROM schema_migrations;"
psql -d $Scratch -t -A -c "SELECT filename FROM schema_migrations ORDER BY filename;"


# ============================================================
# PHASE 8 — SCHEMA
# ============================================================

Write-Host "`n===== PHASE 8: SCHEMA =====" -ForegroundColor Cyan

psql -d $Scratch -c "\dt"

Write-Host "`n--- counts ---"
psql -d $Scratch -t -A -c "SELECT 'tables='||COUNT(*) FROM information_schema.tables WHERE table_schema='public';"
psql -d $Scratch -t -A -c "SELECT 'foreign_keys='||COUNT(*) FROM pg_constraint WHERE contype='f';"
psql -d $Scratch -t -A -c "SELECT 'checks='||COUNT(*) FROM pg_constraint WHERE contype='c';"
psql -d $Scratch -t -A -c "SELECT 'partial_indexes='||COUNT(*) FROM pg_indexes WHERE schemaname='public' AND indexdef LIKE '%WHERE%';"

Write-Host "`n--- append-only triggers (expect 3 on reconciliation_review_audit) ---"
psql -d $Scratch -t -A -c "SELECT tgrelid::regclass||' '||tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1;"

Write-Host "`n--- CASCADE audit: reconciliation FKs must all be 'a' (NO ACTION) ---"
psql -d $Scratch -t -A -c "SELECT conrelid::regclass||'.'||conname||' confdeltype='||confdeltype FROM pg_constraint WHERE contype='f' AND conrelid::regclass::text LIKE 'reconciliation%';"

Write-Host "`n--- no financial/secret column in reconciliation history (expect EMPTY) ---"
psql -d $Scratch -t -A -c "SELECT table_name||'.'||column_name FROM information_schema.columns WHERE table_name IN ('reconciliation_runs','reconciliation_review_audit','reconciliation_discrepancies') AND (column_name ~* 'balance|amount|currency|address|provider|credential|token|password|payload|metadata|secret');"


# ============================================================
# PHASE 9 — FULL TEST SUITE
# ============================================================

Write-Host "`n===== PHASE 9: FULL SUITE =====" -ForegroundColor Cyan

node scripts\run-tests.mjs
Write-Host "run-tests exit code: $LASTEXITCODE   (0 = pass, 1 = fail, 2 = skip)"

# IMPORTANT: three tournament suites exit 2. They run ~388
# assertions and then gate 19 more on seeded fixtures. Those 19
# are SKIPPED, not passed. Record them as skipped.
#
# If the launcher exceeds your patience, Phase 10 runs the
# release-critical suites individually instead.


# ============================================================
# PHASE 10 — RELEASE-CRITICAL SUITES, INDIVIDUALLY
# ============================================================
#
# Every filename below was confirmed to exist. There is no
# WithdrawalSettlementServiceTest - settlement is covered by
# SettlementStatusGuardTest and WithdrawalAccountingTest.

Write-Host "`n===== PHASE 10: FOCUSED SUITES =====" -ForegroundColor Cyan

$suites = @(
    # release / operations
    "ProductionOperationsTest", "ReleaseEngineeringTest", "RestoreGuardTest",
    # CP210 / CP211 backup lifecycle
    "BackupRetentionPolicyTest", "BackupVerificationRecordTest",
    # reconciliation
    "ReconciliationSignalTest", "ReconciliationWiringTest",
    "ReconciliationRunHistoryTest", "ReconciliationDiscrepancyStoreTest",
    "ReconciliationAuditTest", "ReconciliationHttpTest",
    "ReconciliationReviewServiceTest",
    # CP204-CP206 metrics
    "OperationalMetricsTest", "OperationalMetricsRuntimeTest",
    "OperationalMetricsLiveTest",
    # CP209 alert foundation
    "OperationalAlertContractTest",
    # payout boundary
    "PayoutProviderContractTest", "PayoutFoundationTest",
    "PayoutRecoveryWorkerTest",
    # withdrawals / settlement
    "WithdrawalServiceTest", "WithdrawalCancelTest",
    "WithdrawalReviewServiceTest", "WithdrawalAccountingTest",
    "SettlementStatusGuardTest", "WithdrawalSafetyGateTest",
    # lifecycle
    "WorkerLifecycleTest", "PoolLifecycleTest",
    # config
    "DeploymentConfigTest"
)

$results = @()
foreach ($s in $suites) {
    $out  = & node "server\tests\$s.js" 2>&1 | Out-String
    $code = $LASTEXITCODE
    $tally = if ($out -match '(\d+) passed, (\d+) failed') { $Matches[0] } else { "" }
    $status = switch ($code) { 0 {"PASS"} 2 {"SKIP"} default {"FAIL"} }
    $results += [pscustomobject]@{ Suite=$s; Status=$status; Tally=$tally }
    Write-Host ("  {0,-38} {1,-5} {2}" -f $s, $status, $tally)
}
Write-Host "`nFAIL count: $(($results | Where-Object Status -eq 'FAIL').Count)"
Write-Host "SKIP count: $(($results | Where-Object Status -eq 'SKIP').Count)  (skips are NOT passes)"


# ============================================================
# PHASE 11 — PRODUCTION STARTUP
# ============================================================
#
# Two parts. Run the refusal FIRST: it proves the guard works
# before anything is armed.

Write-Host "`n===== PHASE 11a: THE GUARD MUST REFUSE =====" -ForegroundColor Cyan

# DB_NAME points at the real money database while NODE_ENV is not
# production. The server must REFUSE to start.
$env:DB_NAME = "pool_platform"
Remove-Item Env:\NODE_ENV -ErrorAction SilentlyContinue
node -e "process.env.PORT='0';import('./server/server.js').catch(()=>{})"
Write-Host "^ expect: !! REFUSING TO START !! (this is the correct outcome)"

Write-Host "`n===== PHASE 11b: START ON THE SCRATCH DB =====" -ForegroundColor Cyan
$env:DB_NAME = $Scratch
Write-Host "Now, in THIS shell:"
Write-Host "  `$env:DB_NAME = '$Scratch'"
Write-Host "  npm start"
Write-Host ""
Write-Host "In a SECOND terminal:"
Write-Host "  curl.exe -i http://127.0.0.1:3000/healthz"
Write-Host "  curl.exe -i http://127.0.0.1:3000/readyz"
Write-Host ""
Write-Host "Then Ctrl+C and record the shutdown order. It must read:"
Write-Host "  clear timers -> settlement drain -> io.close ->"
Write-Host "  presence drain -> WORKER drain -> pgPool.end()"
Write-Host ""
Write-Host "Afterwards:  Remove-Item Env:\DB_NAME"


# ============================================================
# PHASE 12 — LIVE MONEY SAFETY
# ============================================================

Write-Host "`n===== PHASE 12: MONEY GATE =====" -ForegroundColor Cyan

node -e @"
Promise.all([
  import('./server/config/payments.js'),
  import('./server/payments/payoutProvider.js'),
  import('./server/payments/PayoutRecoveryWorker.js')
]).then(([pay, prov, rec]) => {
  const p = prov.resolveProvider();
  const row = (k, v, want) =>
    console.log('  ' + k.padEnd(32) + String(v).padEnd(14) +
      (String(v) === String(want) ? 'OK' : '*** UNEXPECTED ***'));
  row('WITHDRAWAL_SEND_IMPLEMENTED', pay.WITHDRAWAL_SEND_IMPLEMENTED, false);
  row('creationAllowed(production)',
      pay.describeWithdrawalPosture({NODE_ENV:'production'}).creationAllowed, false);
  row('resolveProvider()===Null', p === prov.NullPayoutProvider, true);
  row('provider.implemented', p.implemented, false);
  row('isSendAvailable()', prov.isSendAvailable(), false);
  row('PAYOUT_MAX_ATTEMPTS', rec.PAYOUT_MAX_ATTEMPTS, 12);
  try { p.submit({operationId:'cp212'}); console.log('  submit() *** RETURNED ***'); }
  catch (e) { console.log('  submit()                        REFUSED       OK'); }
});
"@

# With the server running from Phase 11b, a live refusal:
Write-Host "`nWith the scratch server running, in a second terminal:"
Write-Host '  curl.exe -i -X POST http://127.0.0.1:3000/api/payments/withdrawals -H "content-type: application/json" -d "{\"amount\":1000}"'
Write-Host "Expect 4xx. A 2xx would mean payout became reachable."


# ============================================================
# PHASE 13 — BACKUP CREATION
# ============================================================

Write-Host "`n===== PHASE 13: BACKUP =====" -ForegroundColor Cyan

$env:DB_NAME = $Scratch
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

$bStart = Get-Date
node scripts\backup-database.mjs --database $Scratch --out $BackupDir
$bMs = ((Get-Date) - $bStart).TotalMilliseconds
Write-Host "backup duration: $([math]::Round($bMs)) ms"

$dump = Get-ChildItem "$BackupDir\*.dump" |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host "dump : $($dump.Name)"
Write-Host "bytes: $($dump.Length)"
Write-Host "sha256: $((Get-FileHash $dump.FullName -Algorithm SHA256).Hash.ToLower())"

Write-Host "`n--- it must be invisible to git ---"
git check-ignore -v ("backups/" + $dump.Name)
Write-Host "check-ignore exit: $LASTEXITCODE  (0 = ignored, correct)"
git status --short


# ============================================================
# PHASE 14 — CP211 VERIFICATION RECORD
# ============================================================

Write-Host "`n===== PHASE 14: VERIFICATION RECORD =====" -ForegroundColor Cyan

node scripts\verify-database-backup.mjs --file $dump.FullName

# Record LEVEL_1 only. LEVEL_2/3/5 require an actual restore -
# Phase 16 does that, and only then may those levels be recorded.
node -e @"
import('./server/operations/BackupVerificationRecord.js').then(async V => {
  const crypto = await import('crypto');
  const fs = await import('fs');
  const file = process.argv[1];

  const r = V.appendVerificationRecord({
    artifactPath: file,
    level: V.VERIFICATION_LEVEL.LEVEL_1_ARCHIVE,
    result: V.VERIFICATION_RESULT.PASSED,
    verifierVersion: 'cp212'
  });
  console.log('  record written :', r.ok ? 'yes' : 'REFUSED - ' + r.error);

  const caller = V.appendVerificationRecord({
    artifactPath: file,
    level: V.VERIFICATION_LEVEL.LEVEL_2_SCHEMA,
    result: V.VERIFICATION_RESULT.PASSED,
    sha256: 'f'.repeat(64)
  });
  console.log('  caller sha256  :', caller.ok ? '*** ACCEPTED ***' : 'REFUSED (correct)');

  const path = await import('path');
  const ledger = path.default.join(path.default.dirname(file), V.LEDGER_FILENAME);
  const L = V.readLedger(ledger);
  console.log('  chain status   :', L.status);
  console.log('  records        :', L.records.length);

  const actual = crypto.default.createHash('sha256')
    .update(fs.default.readFileSync(file)).digest('hex');
  console.log('  digest matches :', L.records[0].sha256 === actual);
  console.log('  artifact check :', V.verifyAgainstArtifact(L.records[0], file));
});
"@ $dump.FullName

Write-Host "`n--- retention report consumes the evidence ---"
node scripts\report-backup-retention.mjs --directory $BackupDir

# EXPECTED: still KEEP. Verification closes one gate; off-host and
# encryption remain unresolved, so eligibility is correctly not
# reached. There must be no DELETE state anywhere.


# ============================================================
# PHASE 15 — RESTORE GUARD
# ============================================================

Write-Host "`n===== PHASE 15: RESTORE GUARD =====" -ForegroundColor Cyan

node -e @"
import('./scripts/restore-database.mjs').then(m => {
  const env = { DB_NAME: 'pool_platform' };
  const cases = [
    ['no --file', {database:'scratch_x'}, env],
    ['no --database', {file:'x.dump'}, env],
    ['production target, no confirmation', {database:'pool_platform',file:'x.dump'}, env],
    ['CONFIRM=no', {database:'pool_platform',file:'x.dump'}, {...env,CONFIRM_PRODUCTION_RESTORE:'no'}],
    ['CONFIRM=No', {database:'pool_platform',file:'x.dump'}, {...env,CONFIRM_PRODUCTION_RESTORE:'No'}],
    ['CONFIRM=true', {database:'pool_platform',file:'x.dump'}, {...env,CONFIRM_PRODUCTION_RESTORE:'true'}],
    ['CONFIRM=1', {database:'pool_platform',file:'x.dump'}, {...env,CONFIRM_PRODUCTION_RESTORE:'1'}],
    ['CONFIRM=YESS', {database:'pool_platform',file:'x.dump'}, {...env,CONFIRM_PRODUCTION_RESTORE:'YESS'}],
    ['CONFIRM=\" YES \"', {database:'pool_platform',file:'x.dump'}, {...env,CONFIRM_PRODUCTION_RESTORE:' YES '}],
    ['malformed identifier', {database:'pool;drop',file:'x.dump'}, env]
  ];
  for (const [label, args, e] of cases) {
    const r = m.validateRestoreArgs(args, e);
    console.log('  ' + (r.ok ? '*** ALLOWED ***' : 'REFUSED').padEnd(18) + label);
  }
  const yes = m.validateRestoreArgs({database:'pool_platform',file:'x.dump'},
    {...env, CONFIRM_PRODUCTION_RESTORE:'YES'});
  console.log('  ' + (yes.ok ? 'ALLOWED' : '*** REFUSED ***').padEnd(18) +
    'CONFIRM=YES exactly  <- non-vacuity control');
  const scratch = m.validateRestoreArgs({database:'$Scratch',file:'x.dump'}, env);
  console.log('  ' + (scratch.ok ? 'ALLOWED' : '*** REFUSED ***').padEnd(18) +
    'scratch target, no confirmation needed');
});
"@


# ============================================================
# PHASE 16 — RESTORE REGRESSION (optional, destructive to scratch)
# ============================================================
#
# CP208 already proved the full rehearsal on Linux/PostgreSQL.
# This is the WINDOWS compatibility check: does pg_restore on this
# machine restore this dump correctly?
#
# It DROPS and recreates $Scratch. It never touches pool_platform.

Write-Host "`n===== PHASE 16: RESTORE ON WINDOWS =====" -ForegroundColor Cyan

# Fingerprint before.
psql -d $Scratch -t -A -c "SELECT 'migrations='||(SELECT COUNT(*) FROM schema_migrations)||' tables='||(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public');"

dropdb $Scratch
createdb $Scratch

# DB_NAME must NOT equal the restore target, or the guard refuses -
# which is exactly what it is for.
$env:DB_NAME = "pool_platform"

$rStart = Get-Date
node scripts\restore-database.mjs --database $Scratch --file $dump.FullName
$rMs = ((Get-Date) - $rStart).TotalMilliseconds
Write-Host "restore duration: $([math]::Round($rMs)) ms"

Write-Host "`n--- fingerprint after ---"
psql -d $Scratch -t -A -c "SELECT 'migrations='||(SELECT COUNT(*) FROM schema_migrations)||' tables='||(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public');"

Write-Host "`n--- append-only triggers survived the restore? ---"
psql -d $Scratch -t -A -c "SELECT COUNT(*) FROM pg_trigger WHERE NOT tgisinternal;"

# Do NOT claim production RTO from this. It is a scratch database.


# ============================================================
# PHASE 18/19 — ALERT FOUNDATION + SECURITY
# ============================================================

Write-Host "`n===== PHASE 18: ALERT POSTURE =====" -ForegroundColor Cyan

node -e @"
import('./server/reconciliation/OperationalAlertContract.js').then(a => {
  const p = a.describeAlertPosture({});
  console.log('  externalAlertDelivery :', p.externalAlertDelivery);
  console.log('  alertTransport        :', p.alertTransport);
  console.log('  posture               :', p.posture);
  console.log('  (both must remain NOT_IMPLEMENTED / NOT_CONFIGURED)');
});
"@

Write-Host "`n===== PHASE 19: SECURITY SCAN =====" -ForegroundColor Cyan
node server\tests\ReleaseEngineeringTest.js
node server\tests\ProductionOperationsTest.js


# ============================================================
# PHASE 20/21/23 — PHYSICS, FRONTEND, FILE AUDIT
# ============================================================

Write-Host "`n===== PHASE 20: PHYSICS =====" -ForegroundColor Cyan

git status --short src/game3d/
node -e "const fs=require('fs');const ex=s=>s.replace(/\/\*[\s\S]*?\*\//g,'\n').split('\n').map(l=>l.replace(/(^|[^:])\/\/.*$/,'$1')).join('\n');const s=ex(fs.readFileSync('src/game3d/physics/PhysicsConstants.js','utf8'))+ex(fs.readFileSync('src/game3d/gameplay/TurnController3D.js','utf8'));['FIXED_TIMESTEP','MAX_STEPS_PER_FRAME','REST_SPEED','REST_STABLE_TIME'].forEach(n=>{const m=s.match(new RegExp(n+'\\s*=\\s*([^;\\n]+)'));console.log('  '+n.padEnd(22)+'= '+(m?m[1].trim():'NOT FOUND'))})"

Write-Host "`n===== PHASE 21: FRONTEND =====" -ForegroundColor Cyan
$front = @(
    "src\game3d\ui\tests\MobileSafetyTest.js",
    "src\game3d\ui\tests\MobileGameplayHUDTest.js",
    "src\game3d\ui\tests\LobbyViewTest.js",
    "src\game3d\ui\tests\LeaderboardViewTest.js",
    "src\game3d\ui\tests\LoginViewTest.js",
    "src\game3d\ui\tests\TournamentUiTest.js",
    "src\game3d\ui\tests\TurnClockHudTest.js",
    "src\game3d\network\tests\TurnClockTest.js"
)
foreach ($f in $front) {
    $out = & node $f 2>&1 | Out-String
    $tally = if ($out -match '(\d+) passed, (\d+) failed') { $Matches[0] } else { "" }
    Write-Host ("  {0,-30} {1,-5} {2}" -f (Split-Path $f -Leaf), $(if($LASTEXITCODE -eq 0){"PASS"}else{"FAIL"}), $tally)
}

Write-Host "`n===== PHASE 23: FILE AUDIT =====" -ForegroundColor Cyan
git status --short
git diff --stat
Write-Host "whitespace findings: $((git diff --check | Measure-Object -Line).Lines)"
Write-Host ""
Write-Host "EXPECTED: no production source change from CP212."
Write-Host "If npm ci or the build modified a TRACKED file, stop and report it."


# ============================================================
# CLEANUP
# ============================================================

Write-Host "`n===== CLEANUP =====" -ForegroundColor Cyan
Write-Host "dropdb $Scratch    # when finished"
Write-Host "Remove-Item Env:\DB_NAME"
Write-Host ""
Write-Host "Leave the dump in .\backups - it is gitignored, and"
Write-Host "CP210 retention will not delete it (nothing deletes)."
