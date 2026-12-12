# ============================================================
# CP364 — WINDOWS FINAL VERIFICATION, EVIDENCE CAPTURE
# ============================================================
#
# Run this on the Windows host, from D:\Projects\8ball-web:
#
#     powershell -ExecutionPolicy Bypass -File .\scripts\cp364-windows-evidence.ps1
#
# It writes a full transcript to docs\CP364-EVIDENCE.txt.
#
# ---- HOW THIS DIFFERS FROM THE CP356-CP363 SCRIPTS ----
#
# Those scripts used $ErrorActionPreference = "Stop" plus `throw`
# on every layer. One early failure therefore destroyed all later
# evidence: CP357 would have aborted at step 4 on a DB-less host
# and never reached the build or the browser matrix.
#
# This script RECORDS each layer and continues wherever continuing
# is still meaningful. It aborts only when a layer's failure makes
# every later layer vacuous (no database => the browser matrix
# cannot run at all). Nothing is reinterpreted: each layer is
# recorded as PASS, FAIL, SKIPPED or NOT RUN exactly as observed.
#
# It changes no source, installs nothing except the npm ci that
# section 4 explicitly performs, and makes no claim of its own.

$ErrorActionPreference = "Continue"

$evidence = Join-Path (Get-Location) "docs\CP364-EVIDENCE.txt"

if (-not (Test-Path "docs")) { New-Item -ItemType Directory docs | Out-Null }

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

node --version
npm --version
Write-Host "CWD: $((Get-Location).Path)"

# ============================================================
Section "1. POSTGRESQL"
# ============================================================

$pgOk = $false
$pg = Get-Service postgresql-x64-18 -ErrorAction SilentlyContinue

if (-not $pg) {
    # The service name is version-specific; look for any.
    $pg = Get-Service -Name "postgresql*" -ErrorAction SilentlyContinue |
          Select-Object -First 1
}

if ($pg) {
    Write-Host "Service: $($pg.Name) = $($pg.Status)"
} else {
    Write-Host "No postgresql* service found."
}

$listen = Get-NetTCPConnection -LocalPort 5432 -State Listen -ErrorAction SilentlyContinue

if ($listen) {
    $listen | Select-Object LocalAddress, LocalPort, State | Format-Table -AutoSize
    $pgOk = $true
}

Record "postgresql" $(if ($pgOk) { "LISTENING" } else { "NOT AVAILABLE" })

# ============================================================
Section "2. CHROMIUM"
# ============================================================

npx playwright --version

$pwRoot = Join-Path $env:LOCALAPPDATA "ms-playwright"
$chromium = $null

if (Test-Path $pwRoot) {
    # A bare directory test is NOT sufficient - the directory can
    # exist containing only an empty .links stub. Require a real
    # chromium* folder AND an executable inside it.
    $chromium = Get-ChildItem $pwRoot -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -like "chromium*" }

    if ($chromium) {
        $exe = Get-ChildItem $chromium.FullName -Recurse -Filter "chrome.exe" `
               -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $exe) { $chromium = $null }
        else { Write-Host "Chromium executable: $($exe.FullName)" }
    }
}

Record "chromium" $(if ($chromium) { "READY" } else { "NOT INSTALLED" })

# ============================================================
Section "3. CONTENT BASELINE (hashes, never mtimes)"
# ============================================================

$baselineFiles = @(
    "server/server.js",
    "server/net/PlayerDisconnectGrace.js",
    "server/services/MatchAbandonmentService.js",
    "server/services/MatchSettlementService.js",
    "src/game3d/gameplay/GameplayScene.js",
    "src/game3d/physics/PhysicsConstants.js"
)

# Recorded in CP362 from the same working tree.
$expected = @{
    "server/server.js"                           = "6F41DEF62050190C1E43C23805EA5121AD44F964312955E2C58B0F1373CD11AA"
    "server/net/PlayerDisconnectGrace.js"        = "6D9AFFEDCA4190C54F7594C8660005CD05D3E736A60A64D19695A73A832ADB7D"
    "server/services/MatchAbandonmentService.js" = "CE70F94B5F865717C1FF5EF08946916732EACB3146AA028A19AE7E9CD2A13CE7"
    "server/services/MatchSettlementService.js"  = "D420E08971227DD5932953438E34B2682A67C97470244141414617B8CD8EC4F7"
    "src/game3d/gameplay/GameplayScene.js"       = "400391A7CEBD8D08022B02DC039E09D88D8AAA8A754AC370BAD8EF8CC549B5A7"
    "src/game3d/physics/PhysicsConstants.js"     = "ADD149D0317E05DFE7A4D4494069D7DBAEB228AE8288D1CB31AADF8F793E464A"
}

$baseline = @{}
$drift = 0

foreach ($f in $baselineFiles) {
    if (-not (Test-Path $f)) { Write-Host "MISSING: $f"; $drift++; continue }
    $h = (Get-FileHash $f -Algorithm SHA256).Hash
    $baseline[$f] = $h
    $match = if ($expected[$f] -eq $h) { "matches CP362" } else { "DIFFERS from CP362" }
    if ($expected[$f] -ne $h) { $drift++ }
    Write-Host "$f`n  $h  ($match)"
}

Record "baseline-drift-vs-CP362" $drift

# ============================================================
Section "4. LIVE LEGACY DB GUARDS"
# ============================================================

$legacy = @(
    Get-ChildItem server/tests -Recurse -File -Filter *.js |
        Select-String -Pattern '^\s*check\("[A-Z]0 scratch database permission", false'
)

if ($legacy.Count -gt 0) {
    $legacy | Select-Object Path, LineNumber, Line | Format-Table -AutoSize
}

Record "live-legacy-guards" $legacy.Count

# ============================================================
Section "5. PHYSICS DIGEST A (before everything)"
# ============================================================

$digestA = (node scripts/physics-digest.mjs | Out-String)
Write-Host $digestA
Record "digest-A" $(if ($LASTEXITCODE -eq 0) { "captured" } else { "FAILED" })

# ============================================================
Section "6. npm ci"
# ============================================================
#
# WARNING, from CP348: npm ci deletes node_modules entirely and
# reinstalls. If it is interrupted the tree is left broken - that
# checkpoint ended with @dimforge/rapier3d-compat at 6 of 52 files
# and a failing physics digest. Let this finish.

npm ci
Record "npm-ci" $(if ($LASTEXITCODE -eq 0) { "PASS" } else { "FAIL (exit $LASTEXITCODE)" })

Write-Host "`n-- lockfile after npm ci (must be empty) --"
git diff --stat -- package.json package-lock.json

# ============================================================
Section "7. SECURITY + DEPENDENCY TREE"
# ============================================================

npm audit
Record "npm-audit" $(if ($LASTEXITCODE -eq 0) { "clean" } else { "findings (exit $LASTEXITCODE)" })

npm ls socket.io socket.io-client engine.io engine.io-client ws --depth=3

# ============================================================
Section "8. FULL DATABASE-BACKED TEST RUNNER"
# ============================================================

if (-not $pgOk) {

    Write-Host "SKIPPED - PostgreSQL is not available."
    Write-Host "Without a database these suites skip themselves, which is"
    Write-Host "NOT verification. Recorded as NOT RUN."
    Record "full-runner" "NOT RUN (no database)"

} else {

    $runnerOut = (node scripts/run-tests.mjs 2>&1 | Out-String)
    $runnerExit = $LASTEXITCODE

    Write-Host $runnerOut
    Record "full-runner-exit" $runnerExit

    # Classify from OUTPUT, never from the exit code alone.
    $suitePass = ([regex]::Matches($runnerOut, '(?m)^\s{2}PASS\s{2}\S+\.js')).Count
    $suiteFail = ([regex]::Matches($runnerOut, '(?m)^\s{2}FAIL\s{2}\S+\.js')).Count
    $suiteSkip = ([regex]::Matches($runnerOut, '(?m)^\s{2}SKIP\s{2}\S+\.js')).Count

    Record "suites-PASS" $suitePass
    Record "suites-FAIL" $suiteFail
    Record "suites-SKIP" $suiteSkip

    if ($suiteSkip -gt 0) {
        Write-Host "`n-- suites STILL skipped with a live database (investigate) --"
        [regex]::Matches($runnerOut, '(?m)^\s{2}SKIP\s{2}(\S+\.js).*$') |
            ForEach-Object { Write-Host "   $($_.Groups[1].Value)" }
    }

    if ($suiteFail -gt 0) {
        Write-Host "`n-- FAILING suites: these are REAL database-backed failures --"
        [regex]::Matches($runnerOut, '(?m)^\s{2}FAIL\s{2}(\S+\.js).*$') |
            ForEach-Object { Write-Host "   $($_.Groups[1].Value)" }
        Write-Host "`nDo NOT convert these to skips, weaken assertions, or"
        Write-Host "change money/settlement logic. Report them."
    }
}

# ============================================================
Section "9. PHYSICS DIGEST B (after DB tests)"
# ============================================================

$digestB = (node scripts/physics-digest.mjs | Out-String)
Write-Host $digestB
Record "digest-A-eq-B" $($digestA -eq $digestB)

# ============================================================
Section "10. PRODUCTION BUILD"
# ============================================================

npm run build
$buildExit = $LASTEXITCODE
Record "build" $(if ($buildExit -eq 0) { "PASS" } else { "FAIL (exit $buildExit)" })

# ============================================================
Section "11. PHYSICS DIGEST C (after build) + THREE-WAY PROOF"
# ============================================================
#
# This is the one check CP356, CP357, CP362 and CP363 could never
# reach, because the build never succeeded in a Linux container
# holding Windows-only native bindings.

$digestC = (node scripts/physics-digest.mjs | Out-String)
Write-Host $digestC

if ($buildExit -ne 0) {
    Record "three-way-digest" "NOT ESTABLISHED (build did not succeed)"
} else {
    $threeWay = ($digestA -eq $digestB) -and ($digestB -eq $digestC)
    Record "three-way-digest" $(if ($threeWay) { "A == B == C : PASS" } else { "MISMATCH" })
    if (-not $threeWay) {
        Write-Host "`n-- A --`n$digestA`n-- B --`n$digestB`n-- C --`n$digestC"
    }
}

# ============================================================
Section "12. CONTENT RECHECK (nothing may have changed)"
# ============================================================

$changed = 0
foreach ($f in $baselineFiles) {
    if (-not (Test-Path $f)) { continue }
    $now = (Get-FileHash $f -Algorithm SHA256).Hash
    if ($now -ne $baseline[$f]) {
        Write-Host "CHANGED DURING CP364: $f"
        Write-Host "  was $($baseline[$f])"
        Write-Host "  now $now"
        $changed++
    } else {
        Write-Host "UNCHANGED: $f"
    }
}
Record "source-changed-during-run" $changed

# ============================================================
Section "13. PLAYWRIGHT INVENTORY"
# ============================================================

npx playwright test --list --config=cp309c-d3d11-playwright.config.js
Record "playwright-inventory" $(if ($LASTEXITCODE -eq 0) { "PASS" } else { "FAIL" })

# ============================================================
Section "14. BROWSER REGRESSION MATRIX"
# ============================================================

if (-not $pgOk -or -not $chromium) {

    Write-Host "SKIPPED - requires BOTH PostgreSQL and Chromium."
    Write-Host "  postgresql = $($results['postgresql'])"
    Write-Host "  chromium   = $($results['chromium'])"
    Record "browser-matrix" "NOT RUN"

} else {

    $env:POOL_DISCONNECT_GRACE_MS = "3000"
    Write-Host "POOL_DISCONNECT_GRACE_MS = 3000 (QA seam; never set in deployment)"

    # CP350 first: it is the one that has never executed.
    $specs = @(
        "e2e/cp350-terminal-lifecycle-matrix.spec.js",
        "e2e/cp349-terminal-client-sync.spec.js",
        "e2e/cp346c-post-terminal-reconnect.spec.js",
        "e2e/cp344-active-match-reconnect.spec.js",
        "e2e/cp345-ball-in-hand-reconnect.spec.js",
        "e2e/cp343-consecutive-turn-state.spec.js",
        "e2e/cp309-mobile-visual.spec.js"
    )

    foreach ($spec in $specs) {

        $name = [System.IO.Path]::GetFileNameWithoutExtension($spec)

        Write-Host ""
        Write-Host "---- $spec ----"

        if (-not (Test-Path $spec)) {
            Record $name "SPEC NOT FOUND"
            continue
        }

        # Each spec runs even if an earlier one failed, so one
        # failure does not hide the other six results.
        npx playwright test $spec `
            --config=cp309c-d3d11-playwright.config.js `
            --workers=1 --trace on

        Record $name $(if ($LASTEXITCODE -eq 0) { "PASS" } else { "FAIL (exit $LASTEXITCODE)" })
    }

    Remove-Item Env:POOL_DISCONNECT_GRACE_MS -ErrorAction SilentlyContinue
}

# ============================================================
Section "15. FINAL PHYSICS + STATE"
# ============================================================

$digestFinal = (node scripts/physics-digest.mjs | Out-String)
Write-Host $digestFinal
Record "digest-A-eq-FINAL" $($digestA -eq $digestFinal)

Write-Host "`n-- git status --"
git status --short --untracked-files=all

Write-Host "`n-- package diff --"
git diff --stat -- package.json package-lock.json

# ============================================================
Section "SUMMARY"
# ============================================================

$results.GetEnumerator() | ForEach-Object {
    "{0,-34} {1}" -f $_.Key, $_.Value
}

Write-Host ""
Write-Host "Evidence written to: $evidence"
Write-Host "Send that file back for analysis."

Stop-Transcript | Out-Null
