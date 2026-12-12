# ============================================================
#  CP201 — WINDOWS / POSTGRESQL GATES
# ============================================================
#
#  The phases that cannot run anywhere but this machine.
#  Run each block SEPARATELY and paste the output back. Nothing
#  here is unattended: several blocks create databases, start a
#  server, or reinstall node_modules.
#
#  SAFETY PROPERTIES OF THIS SCRIPT
#
#    * It never prints DB_PASSWORD or any .env contents.
#    * It never restores over the configured database.
#    * It never stages, commits, or deletes repository files.
#    * It never upgrades a package or rewrites package-lock.json.
#    * Phase 6 uses a SCRATCH database, never production data.
#
#  If any block fails, STOP and report the failure rather than
#  working around it.
#
#  ------------------------------------------------------------
#  Usage:  run one block at a time, top to bottom.
#  ------------------------------------------------------------

Set-Location D:\Projects\8ball-web


# ============================================================
# PHASE 1 — ENVIRONMENT RECORD
# ============================================================
# Records the runtime that every later claim is relative to.
# Nothing is modified.

Write-Host "`n===== PHASE 1: ENVIRONMENT =====" -ForegroundColor Cyan

node --version
npm --version

npm config get registry
npm config get package-lock

node -e "const p=require('./package.json');console.log('engines        :',p.engines?JSON.stringify(p.engines):'NOT DECLARED');console.log('packageManager :',p.packageManager||'NOT DECLARED')"

npm ls --depth=0


# ============================================================
# PHASE 2 — CLEAN DEPENDENCY INSTALL
# ============================================================
# npm ci DELETES node_modules and reinstalls from the lockfile.
# That is the point: it proves the lockfile alone reproduces a
# working tree. It does not touch source files.
#
# Record the lockfile hash BEFORE and AFTER. npm ci must not
# rewrite the lockfile; if the hashes differ, STOP.

Write-Host "`n===== PHASE 2: npm ci =====" -ForegroundColor Cyan

$lockBefore = (Get-FileHash package-lock.json -Algorithm SHA256).Hash
$pkgBefore  = (Get-FileHash package.json      -Algorithm SHA256).Hash
Write-Host "package-lock.json SHA256 BEFORE : $lockBefore"

npm ci
Write-Host "npm ci exit code: $LASTEXITCODE"

$lockAfter = (Get-FileHash package-lock.json -Algorithm SHA256).Hash
$pkgAfter  = (Get-FileHash package.json      -Algorithm SHA256).Hash
Write-Host "package-lock.json SHA256 AFTER  : $lockAfter"

if ($lockBefore -ne $lockAfter) {
    Write-Host "*** LOCKFILE WAS REWRITTEN BY npm ci - STOP AND REPORT ***" -ForegroundColor Red
} else {
    Write-Host "lockfile unchanged - correct" -ForegroundColor Green
}
if ($pkgBefore -ne $pkgAfter) {
    Write-Host "*** package.json CHANGED - STOP AND REPORT ***" -ForegroundColor Red
} else {
    Write-Host "package.json unchanged - correct" -ForegroundColor Green
}

npm ls --depth=0

# Windows-native binding that CP200 could not verify from Linux:
Write-Host "`nlightningcss native bindings present:"
Get-ChildItem node_modules\lightningcss\*.node -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty Name


# ============================================================
# PHASE 3 — WINDOWS BUILD GATE
# ============================================================
# This is the CP200 gate that has never completed in any
# non-Windows environment.

Write-Host "`n===== PHASE 3: BUILD =====" -ForegroundColor Cyan

npx vite --version
Measure-Command { npm run build } | Select-Object TotalSeconds
Write-Host "build exit code: $LASTEXITCODE"

Get-ChildItem dist -Recurse |
    Measure-Object -Property Length -Sum |
    Select-Object Count, @{N='TotalMB';E={[math]::Round($_.Sum/1MB,2)}}


# ============================================================
# PHASE 4 — MIGRATIONS (idempotency proof)
# ============================================================
# Run TWICE. The second run must apply zero migrations.

Write-Host "`n===== PHASE 4: MIGRATE (run 1) =====" -ForegroundColor Cyan
npm run migrate
Write-Host "exit code: $LASTEXITCODE"

Write-Host "`n===== PHASE 4: MIGRATE (run 2 - must apply 0) =====" -ForegroundColor Cyan
npm run migrate
Write-Host "exit code: $LASTEXITCODE"


# ============================================================
# PHASE 5 — FULL SUITE, REAL POSTGRESQL
# ============================================================
# The 51 suites CP200 had to skip.
# A skipped suite is NOT a passing suite.

Write-Host "`n===== PHASE 5: FULL TEST SUITE =====" -ForegroundColor Cyan

node scripts\run-tests.mjs
Write-Host "run-tests exit code: $LASTEXITCODE  (0=pass 1=fail)"


# ============================================================
# PHASE 6 — PRODUCTION STARTUP (SCRATCH DB)
# ============================================================
#  >>> READ BEFORE RUNNING <<<
#
#  This arms NODE_ENV=production. Point DB_NAME at a SCRATCH
#  database first - never at live data - and do not expose the
#  port publicly.
#
#  Create the scratch database yourself, then set DB_NAME for
#  this shell only. Adjust the name if you prefer another.

Write-Host "`n===== PHASE 6: PRODUCTION STARTUP =====" -ForegroundColor Cyan
Write-Host "Create a scratch DB first, e.g.:  createdb cp201_startup_check"
Write-Host "Then, in THIS shell only:"
Write-Host '  $env:DB_NAME = "cp201_startup_check"'
Write-Host '  npm run migrate'
Write-Host '  npm start'
Write-Host ""
Write-Host "In a SECOND terminal, probe the endpoints:"
Write-Host '  curl.exe -i http://127.0.0.1:3000/healthz'
Write-Host '  curl.exe -i http://127.0.0.1:3000/readyz'
Write-Host ""
Write-Host "Then stop it with Ctrl+C in the first terminal and record"
Write-Host "the shutdown lines - the drain order matters:"
Write-Host "  settlement drain -> io.close -> presence drain ->"
Write-Host "  WORKER drain -> pgPool.end()"
Write-Host ""
Write-Host "Afterwards, clear the override:  Remove-Item Env:\DB_NAME"


# ============================================================
# PHASE 7 — RUNTIME MONEY GATE
# ============================================================
# Proves the gate from the RUNNING code, not from source text.

Write-Host "`n===== PHASE 7: MONEY GATE (runtime) =====" -ForegroundColor Cyan

# Each value is read from the module that actually exports it:
#   isSendAvailable    -> payoutProvider.js (module-level, NOT a
#                         method on the provider object)
#   PAYOUT_MAX_ATTEMPTS-> PayoutRecoveryWorker.js
#   creationAllowed    -> describeWithdrawalPosture() in payments.js
# A probe that guessed these locations reported "undefined" and
# would have looked like a missing safety control.

node -e @"
Promise.all([
  import('./server/config/payments.js'),
  import('./server/payments/payoutProvider.js'),
  import('./server/payments/PayoutRecoveryWorker.js')
]).then(([pay, prov, rec]) => {
  const p = prov.resolveProvider();
  const row = (k, v, want) =>
    console.log('  ' + k.padEnd(34) + String(v).padEnd(20) +
      (String(v) === String(want) ? 'OK' : '*** UNEXPECTED ***'));

  row('WITHDRAWAL_SEND_IMPLEMENTED', pay.WITHDRAWAL_SEND_IMPLEMENTED, false);
  row('resolveProvider()===Null', p === prov.NullPayoutProvider, true);
  row('provider.implemented', p.implemented, false);
  row('isSendAvailable()', prov.isSendAvailable(), false);
  row('PAYOUT_MAX_ATTEMPTS', rec.PAYOUT_MAX_ATTEMPTS, 12);

  const posture = pay.describeWithdrawalPosture({ NODE_ENV: 'production' });
  row('creationAllowed(production)', posture.creationAllowed, false);
  console.log('  refusal reason                    ' + posture.reason);

  // submit() THROWS synchronously; it does not reject. Call it
  // inside try/catch or the refusal looks like a probe crash.
  try {
    const r = p.submit({ operationId: 'cp201-probe', amount: 1 });
    console.log('  submit() RETURNED *** UNEXPECTED *** : ' + JSON.stringify(r));
  } catch (e) {
    console.log('  submit() REFUSED                  OK  (' + e.message + ')');
  }
}).catch(e => console.log('PROBE ERROR', e.message));
"@


# ============================================================
# PHASE 8 — BACKUP CREATION + VERIFICATION
# ============================================================
# Requires PostgreSQL client tooling.

Write-Host "`n===== PHASE 8: BACKUP =====" -ForegroundColor Cyan

Get-Command pg_dump, pg_restore, psql -ErrorAction SilentlyContinue |
    Select-Object Name, Source

pg_dump --version
pg_restore --version
psql --version

# Create the backup with the CP199 tool (PGPASSWORD is passed via
# the child environment, never on the command line).
node scripts\backup-database.mjs --database pool_platform --out .\backups
Write-Host "backup exit code: $LASTEXITCODE"

$dump = Get-ChildItem .\backups\*.dump |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if ($dump) {
    Write-Host "dump: $($dump.Name)  $([math]::Round($dump.Length/1MB,2)) MB"

    # It must be invisible to git.
    git check-ignore -v ("backups/" + $dump.Name)
    Write-Host "check-ignore exit code: $LASTEXITCODE  (0 = ignored, correct)"

    node scripts\verify-database-backup.mjs --file $dump.FullName
    Write-Host "verify exit code: $LASTEXITCODE"
} else {
    Write-Host "no dump produced" -ForegroundColor Red
}

git status --short


# ============================================================
# PHASE 9 — RESTORE REHEARSAL (SCRATCH ONLY)
# ============================================================
#  >>> NEVER RESTORE OVER pool_platform <<<
#
#  Only run this if Phase 8 produced a verified dump AND
#  pg_restore exists. Times the restore so Phase 11 has a real
#  RTO instead of an invented one.

Write-Host "`n===== PHASE 9: RESTORE REHEARSAL =====" -ForegroundColor Cyan

$rehearsal = "cp201_restore_rehearsal"

Write-Host "creating scratch target: $rehearsal"
createdb $rehearsal

$dump = Get-ChildItem .\backups\*.dump |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1

$elapsed = Measure-Command {
    node scripts\restore-database.mjs --database $rehearsal --file $dump.FullName
}
Write-Host "restore exit code: $LASTEXITCODE"
Write-Host "MEASURED RTO (restore only): $([math]::Round($elapsed.TotalSeconds,1)) s"

# Verify the restored copy - schema inventory and critical tables.
node scripts\verify-database-backup.mjs --file $dump.FullName

psql -d $rehearsal -c "\dt"
psql -d $rehearsal -c "SELECT COUNT(*) AS migrations FROM schema_migrations;"
psql -d $rehearsal -c "SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = 'reconciliation_review_audit'::regclass;"

# Prove the append-only triggers survived the restore. Each of
# these MUST raise an exception.
Write-Host "`nappend-only proof on the RESTORED copy (all 3 must fail):"
psql -d $rehearsal -c "UPDATE reconciliation_review_audit SET action = 'x';"
psql -d $rehearsal -c "DELETE FROM reconciliation_review_audit;"
psql -d $rehearsal -c "TRUNCATE reconciliation_review_audit;"

Write-Host "`ndropping the rehearsal database"
dropdb $rehearsal

# Confirm the production guard still refuses without the exact
# confirmation token. This MUST be refused.
Write-Host "`nproduction-restore guard (must REFUSE):"
node scripts\restore-database.mjs --database pool_platform --file $dump.FullName


# ============================================================
# PHASE 20 — FINAL RE-RUN
# ============================================================
# Only meaningful after every earlier block has passed.

Write-Host "`n===== PHASE 20: FINAL =====" -ForegroundColor Cyan

npm run migrate
node scripts\run-tests.mjs
npm run build

git status --short
Write-Host "whitespace/conflict findings: $((git diff --check | Measure-Object -Line).Lines)"
