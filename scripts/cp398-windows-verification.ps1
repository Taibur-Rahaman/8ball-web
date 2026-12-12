# ============================================================
# CP398 — CP397 AUTHORITATIVE VERIFICATION (Windows + PostgreSQL)
# ============================================================
#
# Run on the Windows host, from D:\Projects\8ball-web:
#
#     powershell -ExecutionPolicy Bypass -File .\scripts\cp398-windows-verification.ps1
#
# Writes docs\CP398-EVIDENCE.txt and docs\CP398-RUNNER.txt.
#
# ---- WHY THIS SCRIPT EXISTS ----
#
# CP397's migration is complete and every predicate was verified
# statically in the build container. Seventeen affected suites
# need PostgreSQL, including all four that assert the posture
# shape CP397 changed and both CP393 closure suites. This host is
# the only place they can execute.
#
# ---- IT RECORDS, IT DOES NOT REINTERPRET ----
#
# Same discipline as cp364 / cp392: $ErrorActionPreference =
# "Continue" so one early failure cannot destroy later evidence;
# classification read from the RUNNER'S OWN OUTPUT, never from a
# process exit code; every layer recorded as observed.
#
# ---- IT CHANGES NO SOURCE ----
#
# No migration, no activation, nothing written to pool_platform.
# The only install is the npm ci that Phase 2 asks for.

$ErrorActionPreference = "Continue"

$evidence = Join-Path (Get-Location) "docs\CP398-EVIDENCE.txt"

if (-not (Test-Path "docs")) {
    New-Item -ItemType Directory docs | Out-Null
}

Start-Transcript -Path $evidence -Force | Out-Null

function Section($n) {
    Write-Host ""
    Write-Host ("=" * 60)
    Write-Host "== $n"
    Write-Host ("=" * 60)
}

$results = [ordered]@{}

function Record($name, $value) {
    $results[$name] = $value
    Write-Host "RESULT  $name = $value"
}

# ============================================================
Section "1. ENVIRONMENT"
# ============================================================

Get-CimInstance Win32_OperatingSystem |
    Select-Object Caption, Version, OSArchitecture | Format-List

Record "node" (& node --version)
Record "npm" (& npm --version)
Record "platform" (& node -p "process.platform")
Record "arch" (& node -p "process.arch")
Record "NODE_ENV" $(if ($env:NODE_ENV) { $env:NODE_ENV } else { "<unset>" })

Get-Service postgresql* -ErrorAction SilentlyContinue |
    Select-Object Name, Status, StartType | Format-Table

$pg = Test-NetConnection -ComputerName 127.0.0.1 -Port 5432 `
    -InformationLevel Quiet -WarningAction SilentlyContinue

Record "postgresql-5432" $(if ($pg) { "LISTENING" } else { "NOT LISTENING" })

netstat -ano | Select-String ":5432" | Select-Object -First 4 |
    ForEach-Object { $_.Line }

# ---- THE PRODUCTION-DATABASE CHECK ----
#
# IMPORTANT, and the reason this section is not a formality:
# .env currently sets DB_NAME=pool_platform, which IS the
# production database name. The suites do NOT use DB_NAME - each
# creates a disposable scratch database via scratchDatabaseName()
# and assertNotProduction() is the tripwire - but that guard is
# the only thing standing between `npm test` and production, so
# it is verified here rather than assumed.

Write-Host ""
Write-Host "---- DB_NAME and the guards that refuse it ----"

if (Test-Path ".env") {
    (Get-Content ".env" | Where-Object { $_ -match "^\s*DB_NAME\s*=" }) |
        ForEach-Object { Write-Host "  .env  $_" }
} else {
    Write-Host "  ABSENT  .env"
}

Select-String -Path "server\tests\support\scratchDatabase.js" `
    -Pattern "FORBIDDEN_DATABASE_NAMES\s*=" -Context 0,1
Select-String -Path "server\config\environment.js" `
    -Pattern "PRODUCTION_DATABASE_NAMES\s*=" -Context 0,1

Write-Host ""
Write-Host "---- the tripwire itself, executed ----"
$scratch = & node server/tests/ScratchDatabaseTest.js 2>&1
$scratch | Select-String -Pattern "passed,|FAIL" | ForEach-Object { $_.Line }

$scratchSummary = $scratch | Select-String -Pattern "passed," |
    Select-Object -Last 1

if ($scratchSummary -and $scratchSummary.Line -match "0 failed") {
    Record "production-db-tripwire" "PASS"
} else {
    Record "production-db-tripwire" "CHECK MANUALLY"
}

if (-not $pg) {
    Write-Host ""
    Write-Host "PostgreSQL is NOT listening. CP398 is BLOCKED by its own"
    Write-Host "stop condition - start PostgreSQL and re-run. Continuing"
    Write-Host "so the non-DB layers are still recorded."
    Record "cp398" "BLOCKED - no PostgreSQL"
}

# ============================================================
Section "2. CLEAN INSTALL"
# ============================================================
#
# NOTE carried from CP348: an INTERRUPTED npm ci leaves
# node_modules unusable. Let it finish.

Write-Host "---- npm ci (several minutes; do not interrupt) ----"

$ciOut = & npm ci 2>&1
$ciCode = $LASTEXITCODE
$ciOut | Select-Object -Last 20

Record "npm-ci" $(if ($ciCode -eq 0) { "PASS" } else { "FAIL (exit $ciCode)" })

foreach ($b in @("node_modules\lightningcss-win32-x64-msvc",
                 "node_modules\@rolldown\binding-win32-x64-msvc")) {
    Write-Host $(if (Test-Path $b) { "PRESENT  $b" } else { "ABSENT   $b" })
}

Record "linux-binding-absent" `
    $(if (Test-Path "node_modules\lightningcss-linux-x64-gnu")
      { "FAIL - present" } else { "PASS" })

$auditOut = & npm audit 2>&1
$auditOut | Select-Object -Last 12
$auditLine = $auditOut | Select-String -Pattern "vulnerabilit" |
    Select-Object -Last 1
Record "npm-audit" $(if ($auditLine) { $auditLine.Line.Trim() } else { "no summary" })

# ============================================================
Section "3+5+6. CP397 CONTRACT AND DIRECTION TESTS"
# ============================================================

$targeted = @(
    "NetworkDirectionBoundaryTest",
    "NetworkActivationReadinessTest",
    "WebhookSignatureTest",
    "ProviderNetworkCompatibilityTest",
    "MoneyRailReadinessTest",
    "PayoutProviderContractTest",
    "AddressValidatorBoundaryTest",
    "NetworkDestinationSafetyTest",
    "ProductionActivationChainIntegrityTest",
    "ProductionActivationExecutionTest",
    "ProductionActivationHandoffTest",
    "ProductionControlPlaneRecoveryTest",
    "ProductionApprovalDecisionTest",
    "ProductionApprovalVerificationTest",
    "ProductionIntegrationApprovalTest",
    "ProductionValidatorRegistrationTest"
)

foreach ($t in $targeted) {

    $path = "server\tests\$t.js"

    if (-not (Test-Path $path)) {
        Record "suite-$t" "FILE NOT FOUND"
        continue
    }

    $out = & node $path 2>&1
    $sum = $out | Select-String -Pattern "passed," | Select-Object -Last 1
    $fails = ($out | Select-String -Pattern "^\s+FAIL\s").Count

    if ($sum) {
        Record "suite-$t" "$($sum.Line.Trim())  [FAIL lines: $fails]"
    } else {
        Record "suite-$t" "RAN NO ASSERTIONS - NOT a pass"
    }

    if ($fails -gt 0) {
        Write-Host "---- failing assertions in $t ----"
        $out | Select-String -Pattern "^\s+FAIL\s" |
            ForEach-Object { $_.Line }
    }

}

# ============================================================
Section "4. THE V8b CHECK - CP397's STATED PREDICTION"
# ============================================================
#
# V8b asserts the inbound closure contains NO module-level
# collection at all. CP393 had to name three static dispatch
# tables (VALIDATORS, DISPOSITIONS, TRANSITIONS/ACTORS) because
# NetworkRegistry and the payout modules were in the closure.
# CP397 removed them, so the expected map is {}.
#
# If this fails, something is still reaching those modules -
# do NOT edit the test, trace the import.

$lifecycle = & node server/tests/WebhookConnectionLifecycleTest.js 2>&1

$lifecycle | Select-String -Pattern "^\s+(PASS|FAIL)\s+(V8|S1|B10)" |
    ForEach-Object { $_.Line }

$v8b = $lifecycle | Select-String -Pattern "^\s+(PASS|FAIL)\s+V8b" |
    Select-Object -First 1

if ($v8b -and $v8b.Line -match "PASS") {
    Record "V8b-collection-map-empty" "PASS"
} elseif ($v8b) {
    Record "V8b-collection-map-empty" "FAIL - STOP AND TRACE"
} else {
    Record "V8b-collection-map-empty" "NOT RUN"
}

$lifeSummary = $lifecycle | Select-String -Pattern "passed," |
    Select-Object -Last 1
Record "suite-WebhookConnectionLifecycleTest" `
    $(if ($lifeSummary) { $lifeSummary.Line.Trim() } else { "RAN NO ASSERTIONS" })

# ============================================================
Section "7. NOWPAYMENTS REGRESSION"
# ============================================================

$np = @(
    "NowPaymentsSignatureTest", "NowPaymentsAdapterTest",
    "MoneyIngressProviderDispatchTest", "DepositSafetyGateTest",
    "DepositExecutionGateIntegrationTest", "DepositIdempotencyTest",
    "IngestionIdempotencyBoundaryTest", "PaymentEventStateMachineTest",
    "PaymentEventIngestionTest", "PaymentCreditProcessorTest"
)

foreach ($t in $np) {
    $out = & node "server\tests\$t.js" 2>&1
    $sum = $out | Select-String -Pattern "passed," | Select-Object -Last 1
    Record "nowpayments-$t" `
        $(if ($sum) { $sum.Line.Trim() } else { "RAN NO ASSERTIONS" })
}

# The three MoneyIngress assertions that could not run without a DB.
Write-Host ""
Write-Host "---- the three previously-skipped money-ingress claims ----"
$ingress = & node server/tests/MoneyIngressProviderDispatchTest.js 2>&1
$ingress | Select-String -Pattern "^\s+(PASS|FAIL|SKIP)\s+(R1b|R3b|R13 )" |
    ForEach-Object { $_.Line }

# ============================================================
Section "8. CP393 REGRESSION"
# ============================================================

foreach ($t in @("CommercialMoneyRailReadinessTest",
                 "WebhookAuthenticityBoundaryTest",
                 "WebhookConnectionLifecycleTest",
                 "WebhookReplayDeliverySafetyTest")) {
    $out = & node "server\tests\$t.js" 2>&1
    $sum = $out | Select-String -Pattern "passed," | Select-Object -Last 1
    $fails = ($out | Select-String -Pattern "^\s+FAIL\s").Count
    Record "cp393-$t" `
        $(if ($sum) { "$($sum.Line.Trim())  [FAIL: $fails]" }
          else { "RAN NO ASSERTIONS" })
}

# ============================================================
Section "9. PAYOUT / WITHDRAWAL REGRESSION"
# ============================================================

$payout = Get-ChildItem "server\tests" -Filter "*.js" |
    Where-Object {
        Select-String -Path $_.FullName -Quiet -Pattern `
            "SUPPORTED_PAYOUT_NETWORKS|payoutProvider|PayoutProviderContract|WithdrawalStateMachine"
    } | Select-Object -ExpandProperty BaseName

Write-Host "Discovered $($payout.Count) payout-referencing suites."

foreach ($t in $payout) {
    $out = & node "server\tests\$t.js" 2>&1
    $sum = $out | Select-String -Pattern "passed," | Select-Object -Last 1
    $fails = ($out | Select-String -Pattern "^\s+FAIL\s").Count
    if ($fails -gt 0 -or -not $sum) {
        Record "payout-$t" `
            $(if ($sum) { "$($sum.Line.Trim())  [FAIL: $fails]" }
              else { "RAN NO ASSERTIONS" })
        $out | Select-String -Pattern "^\s+FAIL\s" |
            ForEach-Object { $_.Line }
    } else {
        Write-Host ("  ok  {0,-44} {1}" -f $t, $sum.Line.Trim())
    }
}

# ============================================================
Section "10. FULL RUNNER - THE AUTHORITATIVE RESULT"
# ============================================================

$runnerLog = "docs\CP398-RUNNER.txt"

& node scripts/run-tests.mjs 2>&1 | Tee-Object -FilePath $runnerLog

Record "runner-exit" $LASTEXITCODE

$log = Get-Content $runnerLog

Record "suites-PASS" ($log | Select-String -Pattern '^\s+PASS\s+\S+Test').Count
Record "suites-SKIP" ($log | Select-String -Pattern '^\s+SKIP\s+\S+Test').Count
Record "suites-FAIL" ($log | Select-String -Pattern '^\s+FAIL\s+\S+Test').Count

Write-Host ""
Write-Host "---- the runner's own totals ----"
$log | Select-String -Pattern "^\s+suites\s|^\s+asserts\s" |
    ForEach-Object { $_.Line }

Write-Host ""
Write-Host "---- RAN NO ASSERTIONS (CP392's false-green guard) ----"
$log | Select-String -Pattern "RAN NO ASSERTIONS" -Context 0,40 |
    ForEach-Object { $_.Line; $_.Context.PostContext }

Write-Host ""
Write-Host "---- failing suites ----"
$log | Select-String -Pattern '^\s+FAIL\s+' | ForEach-Object { $_.Line }

Write-Host ""
Write-Host "CP392 baseline for comparison:"
Write-Host "  230 suites, 226 passed, 4 failed, 0 skipped"
Write-Host "  24,648 passed assertions, 6 failed"
Write-Host "CP397 should remove those 6 failures and add ~41 assertions"
Write-Host "(37 NetworkDirectionBoundaryTest + 4 WebhookSignatureTest L5r),"
Write-Host "and the suite count should rise by 1 to 231."

# ============================================================
Section "11. BUILD"
# ============================================================

$buildOut = & npm run build 2>&1
$buildCode = $LASTEXITCODE
$buildOut | Select-Object -Last 25

Record "build" $(if ($buildCode -eq 0) { "PASS" } else { "FAIL (exit $buildCode)" })

if ($buildCode -ne 0) {
    $buildOut | Select-String -Pattern "Cannot find module|binding|\.node" |
        ForEach-Object { $_.Line }
}

# ============================================================
Section "12. PHYSICS"
# ============================================================

$expected = @{
    "PHYSICS-TEXT-DIGEST"  = "bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6";
    "PHYSICS-CONST-DIGEST" = "bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591";
    "PHYSICS-SIM-DIGEST"   = "71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194";
    "COLLIDER-DIGEST"      = "af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb"
}

$digestOut = & node scripts/physics-digest.mjs 2>&1
$digestOut | Select-String -Pattern "DIGEST" | ForEach-Object { $_.Line }

foreach ($k in $expected.Keys) {
    $line = $digestOut | Select-String -Pattern $k | Select-Object -First 1
    Record "physics-$k" `
        $(if ($line -and $line.Line -match $expected[$k]) { "MATCH" }
          else { "MISMATCH - STOP" })
}

# ============================================================
Section "13+14. ACTIVATION AND SOURCE INTEGRITY"
# ============================================================

& node -e "Promise.all([import('./server/config/deposits.js'),import('./server/payments/PayoutProviderContract.js'),import('./server/config/payments.js'),import('./server/payments/payoutProvider.js'),import('./server/network/CanonicalNetworkDefinitions.js')]).then(([d,p,pc,pp,c])=>{console.log('SUPPORTED_DEPOSIT_NETWORKS  =',JSON.stringify(d.SUPPORTED_DEPOSIT_NETWORKS));console.log('SUPPORTED_PAYOUT_NETWORKS   =',JSON.stringify(p.SUPPORTED_PAYOUT_NETWORKS));console.log('DEPOSIT_RAIL_IMPLEMENTED    =',d.DEPOSIT_RAIL_IMPLEMENTED);console.log('WITHDRAWAL_SEND_IMPLEMENTED =',pc.WITHDRAWAL_SEND_IMPLEMENTED);console.log('payout provider             =',pp.resolveProvider().name,pp.resolveProvider().implemented);console.log('KNOWN_NETWORKS              =',JSON.stringify(c.KNOWN_NETWORKS));})" 2>&1

Write-Host ""
$declarers = Get-ChildItem "server" -Recurse -Filter "*.js" |
    Where-Object { $_.FullName -notmatch "\\tests\\|node_modules" } |
    Where-Object {
        Select-String -Path $_.FullName -Quiet `
            -Pattern "export\s+const\s+KNOWN_NETWORKS\s*="
    }

Record "KNOWN_NETWORKS-declarations" $declarers.Count
$declarers | ForEach-Object { Write-Host "  declarer: $($_.FullName)" }

Record "server-payments-entries" (Get-ChildItem "server\payments").Count
Record "payments-subdirectories" `
    (Get-ChildItem "server\payments" -Directory).Count
Record "server-network-files" (Get-ChildItem "server\network").Count

# ---- protected hashes ----

$protected = [ordered]@{
    "server\server.js"                           = "6F41DEF62050190C1E43C23805EA5121AD44F964312955E2C58B0F1373CD11AA";
    "server\payments\signature.js"               = "3810DADD467B356B1C386AD5187A07A552835E4C1074D8916865E4CFF77EE8D5";
    "server\routes\payments.routes.js"            = "7F1F028F9D7CDB3EBA2EDA679AA4FC6B292C3475DBC3E008F0AA7944D9F9215E";
    "server\net\PlayerDisconnectGrace.js"         = "6D9AFFEDCA4190C54F7594C8660005CD05D3E736A60A64D19695A73A832ADB7D";
    "server\services\MatchAbandonmentService.js"  = "CE70F94B5F865717C1FF5EF08946916732EACB3146AA028A19AE7E9CD2A13CE7";
    "server\services\MatchSettlementService.js"   = "D420E08971227DD5932953438E34B2682A67C97470244141414617B8CD8EC4F7";
    "src\game3d\gameplay\GameplayScene.js"        = "400391A7CEBD8D08022B02DC039E09D88D8AAA8A754AC370BAD8EF8CC549B5A7";
    "src\game3d\physics\PhysicsConstants.js"      = "ADD149D0317E05DFE7A4D4494069D7DBAEB228AE8288D1CB31AADF8F793E464A";
    "scripts\physics-digest.mjs"                  = "2041803567C88D1880A4826585DBD12F6CB6E8A33F92AEDC47CA06E576D06146"
}

# CP383 guard: a hash block that verifies zero files must not report PASS.
if ($protected.Count -ne 9) {
    throw "CP398: expected 9 protected files, found $($protected.Count)"
}

$ok = 0

foreach ($f in $protected.Keys) {

    if (-not (Test-Path $f)) { Write-Host "HASH MISSING | $f"; continue }
    if ($protected[$f].Length -ne 64) {
        Write-Host "HASH MALFORMED BASELINE | $f"; continue
    }

    $got = (Get-FileHash $f -Algorithm SHA256).Hash

    if ($got -eq $protected[$f]) {
        Write-Host "HASH PASS | $f"; $ok++
    } else {
        Write-Host "HASH FAIL | $f"
        Write-Host "      want $($protected[$f])"
        Write-Host "      got  $got"
    }

}

Record "protected" "$ok/9 VERIFIED"

# ---- closures, measured ----

& node -e "const fs=require('fs'),path=require('path');const R=process.cwd();const cl=(e)=>{const s=new Set();const q=[e];while(q.length){const r=q.shift();if(s.has(r))continue;s.add(r);const a=path.join(R,r);if(!fs.existsSync(a))continue;for(const m of fs.readFileSync(a,'utf8').matchAll(/from\s+[\x22\x27](\.[^\x22\x27]+)[\x22\x27]/g))q.push(path.normalize(path.join(path.dirname(r),m[1])).replace(/\\/g,'/'));}return [...s].sort();};const route=cl('server/routes/payments.routes.js');const ad=cl('server/providers/nowpayments/adapter.js');const P=/Payout|Withdrawal|payoutProvider|ValidatorAttestation/;console.log('INBOUND CLOSURE =',route.length);console.log('ADAPTER CLOSURE =',ad.length);console.log('payout in inbound =',route.filter(f=>P.test(f)).join(',')||'NONE');console.log('NetworkRegistry in inbound =',route.includes('server/payments/NetworkRegistry.js'));" 2>&1

Write-Host ""
Write-Host "---- prohibited implementations ----"
foreach ($pat in @("cryptomus", "\bkyc\b", "sanctions", "travel.rule")) {
    $hits = Get-ChildItem "server" -Recurse -Filter "*.js" |
        Where-Object { $_.FullName -notmatch "\\tests\\" } |
        Where-Object { Select-String -Path $_.FullName -Quiet -Pattern $pat }
    Write-Host ("  {0,-16} non-test files: {1}" -f $pat, $hits.Count)
}

# ============================================================
Section "15. GIT DIFF"
# ============================================================

& git status --short 2>&1 | Select-Object -First 60
Write-Host ""
& git diff --stat 2>&1 | Select-Object -Last 25

Write-Host ""
Write-Host "NOTE: most CP39x files are UNTRACKED in this repository, so"
Write-Host "git diff --stat understates the CP397 surface. The full list"
Write-Host "is in docs\CP397-REPORT.md."

# ============================================================
Section "SUMMARY"
# ============================================================

foreach ($k in $results.Keys) {
    Write-Host ("{0,-46} {1}" -f $k, $results[$k])
}

Write-Host ""
Write-Host "Evidence : $evidence"
Write-Host "Runner   : docs\CP398-RUNNER.txt"
Write-Host ""
Write-Host "CP398 is PASS only if ALL of its 17 pass conditions hold."
Write-Host "In particular: 0 failures, 0 skips, V8b = PASS, and no"
Write-Host "critical money suite in the RAN NO ASSERTIONS list."

Stop-Transcript | Out-Null
