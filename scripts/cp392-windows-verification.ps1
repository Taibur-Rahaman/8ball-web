# ============================================================
# CP392 — DB-BACKED MONEY-INGRESS VERIFICATION
# ============================================================
#
# Run on the Windows host, from D:\Projects\8ball-web:
#
#     powershell -ExecutionPolicy Bypass -File .\scripts\cp392-windows-verification.ps1
#
# Writes a full transcript to docs\CP392-EVIDENCE.txt.
#
# ---- WHY THIS SCRIPT EXISTS ----
#
# CP392 sections 2-21 require two things the build container does
# not have: a Windows platform (for native node_modules) and a
# reachable PostgreSQL. Section 1 - the runner-integrity fix - was
# done and verified in the container; everything else needs this
# host.
#
# ---- IT RECORDS, IT DOES NOT REINTERPRET ----
#
# Same discipline as scripts\cp364-windows-evidence.ps1, which is
# the harness that produced the 2026-10-01 baseline:
#
#   * $ErrorActionPreference = "Continue" - one early failure must
#     not destroy every later layer of evidence.
#   * Each layer is recorded as PASS / FAIL / SKIPPED / NOT RUN
#     exactly as observed.
#   * Classification comes from the RUNNER'S OWN OUTPUT, never
#     from a process exit code. CP392 section 1 fixed the runner so
#     a suite that ran no assertions reports SKIP; this script
#     reads that word rather than second-guessing it.
#   * Nothing is installed except the `npm ci` section 2 asks for.
#   * No secret is printed. Credentials are reported as PRESENT or
#     ABSENT only.
#
# ---- IT CHANGES NO SOURCE AND ACTIVATES NOTHING ----
#
# No migration is written, no network is activated, no approval
# state is touched, and nothing is run against pool_platform.

$ErrorActionPreference = "Continue"

$evidence = Join-Path (Get-Location) "docs\CP392-EVIDENCE.txt"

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
Section "0. ENVIRONMENT"
# ============================================================

Get-CimInstance Win32_OperatingSystem |
    Select-Object Caption, Version, OSArchitecture | Format-List

Write-Host "cwd      : $(Get-Location)"
Write-Host "date UTC : $((Get-Date).ToUniversalTime().ToString('u'))"

# ============================================================
Section "2. WINDOWS NODE MODULE INTEGRITY"
# ============================================================

$platform = (& node -p "process.platform") 2>&1
$arch     = (& node -p "process.arch") 2>&1
$nodever  = (& node -p "process.version") 2>&1

Write-Host "process.platform = $platform"
Write-Host "process.arch     = $arch"
Write-Host "process.version  = $nodever"

Record "platform" $platform
Record "arch" $arch
Record "node-version" $nodever

if ($platform -ne "win32") {
    Record "platform-expected-win32" "FAIL"
} else {
    Record "platform-expected-win32" "PASS"
}

# ---- npm ci ----
#
# package-lock.json is authoritative. CP392 forbids copying Linux
# binaries into Windows node_modules and forbids pinning arbitrary
# versions; a clean install from the lockfile is the whole fix for
# the lightningcss.linux-x64-gnu.node error.
#
# NOTE carried from CP348: an INTERRUPTED npm ci leaves
# node_modules unusable. Let this finish.

Write-Host ""
Write-Host "---- npm ci (may take a few minutes; do not interrupt) ----"

$ciOut = & npm ci 2>&1
$ciCode = $LASTEXITCODE

$ciOut | Select-Object -Last 25

if ($ciCode -eq 0) {
    Record "npm-ci" "PASS"
} else {
    Record "npm-ci" "FAIL (exit $ciCode)"
}

# Did the correct native bindings land?
$winBindings = @(
    "node_modules\lightningcss-win32-x64-msvc",
    "node_modules\@rolldown\binding-win32-x64-msvc"
)

foreach ($b in $winBindings) {
    if (Test-Path $b) {
        Write-Host "PRESENT  $b"
    } else {
        Write-Host "ABSENT   $b"
    }
}

$linuxBinding = "node_modules\lightningcss-linux-x64-gnu"

if (Test-Path $linuxBinding) {
    Record "linux-binding-wrongly-present" "FAIL"
} else {
    Record "linux-binding-wrongly-present" "PASS (absent, correct)"
}

# ============================================================
Section "3. POSTGRESQL PRECONDITION"
# ============================================================

$pg = Test-NetConnection -ComputerName 127.0.0.1 -Port 5432 `
    -InformationLevel Quiet -WarningAction SilentlyContinue

if ($pg) {
    Record "postgresql-5432" "LISTENING"
} else {
    Record "postgresql-5432" "NOT LISTENING"
}

# ---- credentials: PRESENCE ONLY, never values ----
#
# CP392 section 3 forbids printing passwords or secrets. Each
# variable is reported as PRESENT or ABSENT and nothing else.

if (Test-Path ".env") {

    $envNames = @(
        "DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD",
        "PAYMENT_WEBHOOK_SECRET", "NOWPAYMENTS_IPN_SECRET",
        "NOWPAYMENTS_API_KEY", "NODE_ENV"
    )

    $envLines = Get-Content ".env"

    foreach ($n in $envNames) {

        $hit = $envLines | Where-Object { $_ -match "^\s*$n\s*=" }

        if ($hit) {
            # DB_NAME is the one value that must be VISIBLE, because
            # section 3 requires proving the test database is not
            # the production one. It is not a secret.
            if ($n -eq "DB_NAME" -or $n -eq "NODE_ENV") {
                $val = ($hit[0] -replace "^\s*$n\s*=\s*", "").Trim()
                Write-Host "PRESENT  $n = $val"
                Record "env-$n" $val
            } else {
                Write-Host "PRESENT  $n = <redacted>"
            }
        } else {
            Write-Host "ABSENT   $n"
        }

    }

} else {
    Write-Host "ABSENT   .env"
}

# ---- the production-database guard ----
#
# Read from source, not asserted here. environment.js holds
# PRODUCTION_DATABASE_NAMES and scratchDatabase.js holds
# FORBIDDEN_DATABASE_NAMES; both name pool_platform.

Write-Host ""
Write-Host "---- production DB guards (from source) ----"

Select-String -Path "server\config\environment.js" `
    -Pattern "PRODUCTION_DATABASE_NAMES" -Context 0,2

Select-String -Path "server\tests\support\scratchDatabase.js" `
    -Pattern "FORBIDDEN_DATABASE_NAMES" -Context 0,2

$dbName = $results["env-DB_NAME"]

if ($dbName -eq "pool_platform") {
    Record "test-db-is-production" "FAIL - STOP, DB_NAME is pool_platform"
} else {
    Record "test-db-is-production" "PASS (not pool_platform)"
}

if (-not $pg) {
    Write-Host ""
    Write-Host "PostgreSQL is NOT reachable. Sections 4-15 would all"
    Write-Host "self-skip, which is exactly the CP391 gap this"
    Write-Host "checkpoint exists to close. Start PostgreSQL and"
    Write-Host "re-run. Continuing so the remaining layers are still"
    Write-Host "recorded."
    Record "db-backed-verification" "NOT RUN - no PostgreSQL"
}

# ============================================================
Section "4+17. THE REAL TEST RUNNER, FULL RUN"
# ============================================================
#
# node scripts/run-tests.mjs is the canonical command (npm test
# wraps it). Classification is read from its output.

Write-Host "---- full run; this takes several minutes ----"

$runnerLog = "docs\CP392-RUNNER.txt"

& node scripts/run-tests.mjs 2>&1 | Tee-Object -FilePath $runnerLog

$runnerCode = $LASTEXITCODE

$log = Get-Content $runnerLog

$suitePass = ($log | Select-String -Pattern '^\s+PASS\s+\S+Test').Count
$suiteSkip = ($log | Select-String -Pattern '^\s+SKIP\s+\S+Test').Count
$suiteFail = ($log | Select-String -Pattern '^\s+FAIL\s+\S+Test').Count

Record "suites-PASS" $suitePass
Record "suites-SKIP" $suiteSkip
Record "suites-FAIL" $suiteFail
Record "runner-exit" $runnerCode

Write-Host ""
Write-Host "---- the runner's own totals ----"
$log | Select-String -Pattern "^\s+suites\s|^\s+asserts\s" |
    ForEach-Object { $_.Line }

Write-Host ""
Write-Host "---- suites that RAN NO ASSERTIONS (CP392 section 1) ----"
$log | Select-String -Pattern "RAN NO ASSERTIONS" -Context 0,40 |
    ForEach-Object { $_.Line; $_.Context.PostContext }

Write-Host ""
Write-Host "---- FAILING suites, if any ----"
$log | Select-String -Pattern '^\s+FAIL\s+' | ForEach-Object { $_.Line }

# ============================================================
Section "4b+5. THE SUITES CP391 COULD NOT RUN"
# ============================================================
#
# Discovered from the runner log rather than assumed, as section 4
# requires. Any suite whose name the log reports is checked for the
# word PASS; the three CP392 names it calls out are reported
# individually.

$mustRun = @(
    "WebhookSignatureTest",
    "PaymentEventStateMachineTest",
    "RecoveryFailurePathLivenessTest",
    # CP393 migrated six stale assertions across these four.
    # All four are DB-gated, so this host is the only place they
    # can execute.
    "CommercialMoneyRailReadinessTest",
    "WebhookAuthenticityBoundaryTest",
    "WebhookReplayDeliverySafetyTest",
    "IngestionIdempotencyBoundaryTest",
    "WebhookConnectionLifecycleTest",
    "DuplicatePathPoolSafetyTest",
    "PaymentEventIngestionTest",
    "PaymentEventFlowTest",
    "PaymentConcurrencyTest",
    "MoneyIngressProviderDispatchTest",
    "NowPaymentsAdapterTest",
    "NowPaymentsSignatureTest",
    "TestRunnerParserTest"
)

foreach ($s in $mustRun) {

    $line = $log | Select-String -Pattern "^\s+(PASS|SKIP|FAIL)\s+$s\.js" |
        Select-Object -First 1

    if ($line) {
        Write-Host $line.Line.Trim()
        $verdict = ($line.Line.Trim() -split "\s+")[0]
        Record "suite-$s" $verdict
    } else {
        Record "suite-$s" "NOT FOUND IN RUNNER OUTPUT"
    }

}

# ============================================================
Section "5. S1 ROUTE HASH - THE TEST MUST EXECUTE"
# ============================================================
#
# CP392 section 5 forbids calculating the hash by hand and calling
# S1 passed. So S1's own assertion line is extracted from the
# suite's real output.

Write-Host "---- RecoveryFailurePathLivenessTest, verbose ----"

$s1Out = & node server/tests/RecoveryFailurePathLivenessTest.js 2>&1

$s1Out | Select-String -Pattern "^\s+(PASS|FAIL|SKIP)\s+S1" |
    ForEach-Object { $_.Line }

$s1Line = $s1Out | Select-String -Pattern "^\s+(PASS|FAIL)\s+S1" |
    Select-Object -First 1

if ($s1Line -and $s1Line.Line -match "PASS") {
    Record "S1-executed-and-passed" "PASS"
} elseif ($s1Line) {
    Record "S1-executed-and-passed" "FAIL"
} else {
    Record "S1-executed-and-passed" "NOT RUN (suite self-skipped)"
}

$s1Out | Select-String -Pattern "passed,.*failed" |
    Select-Object -Last 1 | ForEach-Object { $_.Line }

# The exact, unabbreviated hashes section 5 asks to be reported.
Write-Host ""
Write-Host "---- route whole-file SHA256 ----"
$routeHash = (Get-FileHash "server\routes\payments.routes.js" `
    -Algorithm SHA256).Hash
Write-Host "CP391 old baseline : D324A6F95ED26E9ED73B7D059BE2B1AFFCB8240121F8C699E7CDBF3844EC5FBD"
Write-Host "CP391 new baseline : 7F1F028F9D7CDB3EBA2EDA679AA4FC6B292C3475DBC3E008F0AA7944D9F9215E"
Write-Host "actual now         : $routeHash"
Record "route-sha256" $routeHash

# ============================================================
Section "6-15. MONEY-INGRESS RUNTIME ASSERTIONS"
# ============================================================
#
# These live in MoneyIngressProviderDispatchTest and are the
# assertions CP391 could only simulate. With a database the three
# previously-skipped ones (R1b, R3b, R13) must RUN.

Write-Host "---- MoneyIngressProviderDispatchTest, full output ----"

$ingressOut = & node server/tests/MoneyIngressProviderDispatchTest.js 2>&1

$ingressOut

$ingressSummary = $ingressOut |
    Select-String -Pattern "passed,.*failed" |
    Select-Object -Last 1

if ($ingressSummary) {
    Record "money-ingress-summary" $ingressSummary.Line.Trim()
}

# The specific CP392 claims, each read from its own output line.
$claims = @{
    "legacy-ingress-R1"        = "R1 ";
    "legacy-recorded-R1b"      = "R1b";
    "nowpayments-ingress-R3"   = "R3 ";
    "nowpayments-recorded-R3b" = "R3b";
    "duplicate-idempotent-R13" = "R13 ";
    "provider-isolation-R8"    = "R8 ";
    "provider-isolation-R9"    = "R9 ";
    "provider-ambiguous-R9b"   = "R9b";
    "envelope-validated-R10"   = "R10 ";
    "precision-rejected-R19"   = "R19 ";
    "fail-closed-R14"          = "R14 "
}

Write-Host ""
Write-Host "---- CP392 claim extraction ----"

foreach ($k in $claims.Keys) {

    $pat = "^\s+(PASS|FAIL|SKIP)\s+" + [regex]::Escape($claims[$k])

    $line = $ingressOut | Select-String -Pattern $pat |
        Select-Object -First 1

    if ($line) {
        $verdict = ($line.Line.Trim() -split "\s+")[0]
        Record $k $verdict
    } else {
        Record $k "NOT FOUND"
    }

}

# ---- 12. precision, and 14/15. the API client ----

Write-Host ""
Write-Host "---- NowPaymentsAdapterTest (precision, client, timeout) ----"

$adapterOut = & node server/tests/NowPaymentsAdapterTest.js 2>&1

$adapterOut | Select-String -Pattern "^\s+(PASS|FAIL)\s+(B|H)" |
    ForEach-Object { $_.Line }

$adapterOut | Select-String -Pattern "passed,.*failed" |
    Select-Object -Last 1 | ForEach-Object { $_.Line }

$adapterSummary = $adapterOut |
    Select-String -Pattern "passed,.*failed" | Select-Object -Last 1

if ($adapterSummary) {
    Record "adapter-summary" $adapterSummary.Line.Trim()
}

# ============================================================
Section "13. ACTIVATION STATE - MUST BE UNCHANGED"
# ============================================================

& node -e "Promise.all([import('./server/config/deposits.js'),import('./server/compliance/ComplianceModel.js')]).then(([d,c])=>{console.log('SUPPORTED_DEPOSIT_NETWORKS   =',JSON.stringify(d.SUPPORTED_DEPOSIT_NETWORKS));console.log('DEPOSIT_RAIL_IMPLEMENTED     =',d.DEPOSIT_RAIL_IMPLEMENTED);console.log('COMPLIANCE_POLICY_CONFIGURED =',c.COMPLIANCE_POLICY_CONFIGURED);console.log('ALLOWED_JURISDICTIONS        =',JSON.stringify(c.ALLOWED_JURISDICTIONS));})" 2>&1

# ============================================================
Section "16. BUILD"
# ============================================================

$buildOut = & npm run build 2>&1
$buildCode = $LASTEXITCODE

$buildOut | Select-Object -Last 30

if ($buildCode -eq 0) {
    Record "build" "PASS"
} else {
    Record "build" "FAIL (exit $buildCode)"
    Write-Host ""
    Write-Host "---- native dependency errors, if any ----"
    $buildOut | Select-String -Pattern "Cannot find module|binding|\.node" |
        ForEach-Object { $_.Line }
}

# ============================================================
Section "18. NPM AUDIT"
# ============================================================

$auditOut = & npm audit 2>&1
$auditOut | Select-Object -Last 20

$auditSummary = $auditOut |
    Select-String -Pattern "vulnerabilities" | Select-Object -Last 1

if ($auditSummary) {
    Record "npm-audit" $auditSummary.Line.Trim()
} else {
    Record "npm-audit" "no summary line"
}

# ============================================================
Section "19. PHYSICS IMMUTABILITY"
# ============================================================

$expected = @{
    "PHYSICS-TEXT-DIGEST"  = "bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6";
    "PHYSICS-CONST-DIGEST" = "bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591";
    "PHYSICS-SIM-DIGEST"   = "71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194";
    "COLLIDER-DIGEST"      = "af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb"
}

$digestOut = & node scripts/physics-digest.mjs 2>&1
$digestOut | Select-String -Pattern "DIGEST" | ForEach-Object { $_.Line }

$physicsOk = $true

foreach ($k in $expected.Keys) {

    $line = $digestOut | Select-String -Pattern $k | Select-Object -First 1

    if ($line -and $line.Line -match $expected[$k]) {
        Record "physics-$k" "MATCH"
    } else {
        Record "physics-$k" "MISMATCH - STOP"
        $physicsOk = $false
    }

}

if (-not $physicsOk) {
    Write-Host ""
    Write-Host "PHYSICS DIGEST MISMATCH. CP392 section 19 says STOP."
}

# ============================================================
Section "20. PROTECTED FILES"
# ============================================================

$protected = [ordered]@{
    "server\server.js"                            = "6F41DEF62050190C1E43C23805EA5121AD44F964312955E2C58B0F1373CD11AA";
    "server\net\PlayerDisconnectGrace.js"          = "6D9AFFEDCA4190C54F7594C8660005CD05D3E736A60A64D19695A73A832ADB7D";
    "server\services\MatchAbandonmentService.js"   = "CE70F94B5F865717C1FF5EF08946916732EACB3146AA028A19AE7E9CD2A13CE7";
    "server\services\MatchSettlementService.js"    = "D420E08971227DD5932953438E34B2682A67C97470244141414617B8CD8EC4F7";
    "src\game3d\gameplay\GameplayScene.js"         = "400391A7CEBD8D08022B02DC039E09D88D8AAA8A754AC370BAD8EF8CC549B5A7";
    "src\game3d\physics\PhysicsConstants.js"       = "ADD149D0317E05DFE7A4D4494069D7DBAEB228AE8288D1CB31AADF8F793E464A";
    "server\payments\signature.js"                 = "3810DADD467B356B1C386AD5187A07A552835E4C1074D8916865E4CFF77EE8D5"
}

# Guard against the CP383 defect: a hash block that verifies zero
# files and reports PASS. The count is asserted before the loop.
if ($protected.Count -ne 7) {
    throw "CP392: expected 7 protected files, found $($protected.Count)"
}

$protOk = 0

foreach ($f in $protected.Keys) {

    if (-not (Test-Path $f)) {
        Write-Host "HASH MISSING | $f"
        continue
    }

    $want = $protected[$f]

    if ($want.Length -ne 64) {
        Write-Host "HASH MALFORMED BASELINE | $f (len $($want.Length))"
        continue
    }

    $got = (Get-FileHash $f -Algorithm SHA256).Hash

    if ($got -eq $want) {
        Write-Host "HASH PASS | $f"
        $protOk++
    } else {
        Write-Host "HASH FAIL | $f"
        Write-Host "      want $want"
        Write-Host "      got  $got"
    }

}

Record "protected" "$protOk/7 VERIFIED"

# ============================================================
Section "21. PROVIDER TREE"
# ============================================================

$paymentsEntries = (Get-ChildItem "server\payments").Count
Record "server-payments-entries" $paymentsEntries

$railNamed = (Get-ChildItem "server\payments" |
    Where-Object { $_.Name -match "nowpayment|cryptomus|oxapay" }).Count
Record "rail-named-in-payments" $railNamed

Write-Host ""
Write-Host "---- server\providers\nowpayments ----"
Get-ChildItem "server\providers\nowpayments" | Select-Object Name, Length

$cryptomus = (Select-String -Path "server\*.js","server\**\*.js" `
    -Pattern "cryptomus" -SimpleMatch -ErrorAction SilentlyContinue).Count
Record "cryptomus-implementation" $cryptomus

$routeCount = (Select-String -Path "server\routes\payments.routes.js" `
    -Pattern "router\.(get|post|put|patch|delete)\(").Count
Record "payments-routes-declared" $routeCount

$rawMounts = (Select-String -Path "server\server.js" `
    -Pattern "app\.use\(RAW_BODY_PATH").Count
Record "raw-body-mounts" $rawMounts

# ============================================================
Section "SUMMARY"
# ============================================================

foreach ($k in $results.Keys) {
    Write-Host ("{0,-34} {1}" -f $k, $results[$k])
}

Write-Host ""
Write-Host "Evidence written to: $evidence"
Write-Host "Runner log:          docs\CP392-RUNNER.txt"
Write-Host ""
Write-Host "CP392 is PASS only if every condition in section 22 holds."
Write-Host "In particular: no critical money suite may appear in the"
Write-Host "RAN NO ASSERTIONS list, and S1 must have EXECUTED."

Stop-Transcript | Out-Null
