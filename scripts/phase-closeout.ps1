<#
.SYNOPSIS
    Automated phase closeout for /goal and manual single-phase workflows.
.DESCRIPTION
    Runs in order:
      1. goal-assert.ps1 snapshot verification
      2. Whitelist backport without -Force (unless -SkipSync) and lists remote D files
      3. Static guard + tests/build (mechanically reuses cache if src/ unchanged since last green commit)
      4. Project sensitive-word scan (scripts/test-sensitive-words.ps1)
      5. Explicit-path git add + pathspec git commit
      6. Marks phase [x] in progress plan file only when all steps succeed
    Output is strictly capped at <= 10 lines.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Phase,

    [Parameter(Mandatory = $true)]
    [string]$CommitMessage,

    [string[]]$StagePaths = @(),
    [string]$PlanPath = "",
    [string]$SnapshotPath = ".local-plans/goal-snapshot.json",
    [switch]$SkipSync,
    [switch]$ForceVerify,
    [switch]$DryRun,
    [int]$SyncTimeoutSeconds = 120,
    [int]$VerifyTimeoutSeconds = 300
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$repoRoot = Split-Path -Parent $PSScriptRoot
$cacheFile = Join-Path $repoRoot ".local-plans/last-green-verify.json"
$verifyLog = Join-Path $repoRoot ".local-plans/phase-closeout-verify.log"

function Invoke-TimedProcess {
    param(
        [string]$FilePath,
        [string]$Arguments,
        [int]$TimeoutSec,
        [string]$LogFile
    )
    $stdoutFile = "$LogFile.out"
    $stderrFile = "$LogFile.err"
    $proc = Start-Process -FilePath $FilePath -ArgumentList $Arguments `
        -WorkingDirectory $repoRoot -NoNewWindow -PassThru `
        -RedirectStandardOutput $stdoutFile -RedirectStandardError $stderrFile
    # Access Handle before WaitForExit so PowerShell 5.1 populates ExitCode reliably.
    $null = $proc.Handle
    $finished = $proc.WaitForExit($TimeoutSec * 1000)
    if (-not $finished) {
        try { $proc.Kill() } catch {}
        return @{ ExitCode = 124; TimedOut = $true; Output = "Process timed out after ${TimeoutSec}s" }
    }
    $proc.WaitForExit()
    $exitCode = if ($null -eq $proc.ExitCode) { 1 } else { [int]$proc.ExitCode }
    $outText = ""
    if (Test-Path -LiteralPath $stdoutFile) { $outText += (Get-Content -LiteralPath $stdoutFile -Raw -ErrorAction SilentlyContinue) }
    if (Test-Path -LiteralPath $stderrFile) { $outText += "`n" + (Get-Content -LiteralPath $stderrFile -Raw -ErrorAction SilentlyContinue) }
    Remove-Item -LiteralPath $stdoutFile, $stderrFile -Force -ErrorAction SilentlyContinue
    if ($LogFile) {
        $dir = Split-Path -Parent $LogFile
        if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
        [System.IO.File]::WriteAllText($LogFile, $outText, (New-Object System.Text.UTF8Encoding($false)))
    }
    return @{ ExitCode = $exitCode; TimedOut = $false; Output = $outText }
}

Push-Location $repoRoot
try {
    $summaryLines = New-Object System.Collections.Generic.List[string]
    $modeTag = if ($DryRun) { "DRY-RUN" } else { "RUN" }
    $summaryLines.Add("[phase-closeout] Phase=$Phase Mode=$modeTag")

    # 1. Assert baseline snapshot
    $assertOut = & powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "goal-assert.ps1") -SnapshotPath $SnapshotPath
    if ($LASTEXITCODE -ne 0) {
        Write-Output ($assertOut -join "`n")
        exit $LASTEXITCODE
    }
    $summaryLines.Add("1. Assert: PASS")

    # 2. Backport sync (no -Force) + list remote D files
    if ($SkipSync) {
        $summaryLines.Add("2. Sync: skipped (-SkipSync)")
    } else {
        $syncScript = Join-Path $env:USERPROFILE ".gemini\config\skills\aistudio-plan-relay\scripts\sync_from_aistudio.ps1"
        if (-not (Test-Path -LiteralPath $syncScript -PathType Leaf)) {
            Write-Output "[phase-closeout] FAIL sync script not found: $syncScript"
            exit 1
        }
        if (-not $DryRun) {
            $syncRes = Invoke-TimedProcess -FilePath "powershell" `
                -Arguments "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$syncScript`"" `
                -TimeoutSec $SyncTimeoutSeconds -LogFile (Join-Path $repoRoot ".local-plans/phase-closeout-sync.log")
            if ($syncRes.ExitCode -ne 0) {
                Write-Output "[phase-closeout] FAIL sync exit=$($syncRes.ExitCode) timedOut=$($syncRes.TimedOut)"
                exit $syncRes.ExitCode
            }
        }
        $remoteDeleted = @(& git diff --name-status --no-renames HEAD aistudio/main 2>$null | Where-Object { $_ -match '^D\s+' } | ForEach-Object { ($_ -split '\s+', 2)[1] })
        $delInfo = if ($remoteDeleted.Count -gt 0) { "remoteD=$($remoteDeleted.Count) [$($remoteDeleted -join ', ')]" } else { "remoteD=0" }
        if ($delInfo.Length -gt 110) { $delInfo = $delInfo.Substring(0, 107) + "..." }
        $syncLabel = if ($DryRun) { "dry-run" } else { "synced" }
        $summaryLines.Add("2. Sync: $syncLabel | $delInfo")
    }

    # 3. Static guard + tests/verification (mechanical src/ diff cache check)
    $canReuseCache = $false
    $cachedRecord = $null
    if (-not $ForceVerify -and (Test-Path -LiteralPath $cacheFile -PathType Leaf)) {
        try {
            $cachedRecord = Get-Content -LiteralPath $cacheFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($cachedRecord -and $cachedRecord.commit) {
                & git cat-file -e "$($cachedRecord.commit)^{commit}" 2>$null
                if ($LASTEXITCODE -eq 0) {
                    & git diff --quiet $cachedRecord.commit -- src/
                    $srcDiffClean = ($LASTEXITCODE -eq 0)
                    $srcUntracked = @(& git ls-files --others --exclude-standard -- src/)
                    if ($srcDiffClean -and $srcUntracked.Count -eq 0) {
                        $canReuseCache = $true
                    }
                }
            }
        } catch {
            $canReuseCache = $false
        }
    }

    $labelCached = -join ([char[]]@(0x6CBF, 0x7528, 0x5FEB, 0x53D6))
    $labelRealRun = -join ([char[]]@(0x5BE6, 0x8DD1))

    if ($canReuseCache) {
        $guardRes = Invoke-TimedProcess -FilePath "cmd.exe" -Arguments "/c npm.cmd run guard" -TimeoutSec 90 -LogFile $verifyLog
        if ($guardRes.ExitCode -ne 0) {
            Write-Output "[phase-closeout] FAIL guard exit=$($guardRes.ExitCode)"
            exit $guardRes.ExitCode
        }
        $shortBase = $cachedRecord.commit.Substring(0, [Math]::Min(7, $cachedRecord.commit.Length))
        $summaryLines.Add(("3. Verify: {0} (guard PASS; src/ unchanged since {1}) | tests={2} failed={3}" -f $labelCached, $shortBase, $cachedRecord.testsPassed, $cachedRecord.testsFailed))
    } else {
        $checkRes = Invoke-TimedProcess -FilePath "cmd.exe" -Arguments "/c npm.cmd run check" -TimeoutSec $VerifyTimeoutSeconds -LogFile $verifyLog
        if ($checkRes.ExitCode -ne 0) {
            Write-Output "[phase-closeout] FAIL npm run check exit=$($checkRes.ExitCode) timedOut=$($checkRes.TimedOut) log=.local-plans/phase-closeout-verify.log"
            exit $checkRes.ExitCode
        }
        $passedTests = 0
        $failedTests = 0
        $plainOut = $checkRes.Output -replace '\x1b\[[0-9;]*m', ''
        if ($plainOut -match 'Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(\d+)\s+passed') {
            if ($Matches[1]) { $failedTests = [int]$Matches[1] }
            $passedTests = [int]$Matches[2]
        }
        $cachedRecord = [ordered]@{
            commit      = (& git rev-parse HEAD).Trim()
            testsPassed = $passedTests
            testsFailed = $failedTests
            updatedAt   = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        }
        $summaryLines.Add(("3. Verify: {0} | tests={1} failed={2}" -f $labelRealRun, $passedTests, $failedTests))
    }

    # 4. Determine explicit target paths and run sensitive scan
    $targetPaths = New-Object System.Collections.Generic.List[string]
    if ($StagePaths.Count -gt 0) {
        foreach ($entry in $StagePaths) {
            foreach ($p in ($entry -split ',')) {
                $clean = ($p.Trim().Replace('\', '/') -replace '^\./', '')
                if (-not [string]::IsNullOrWhiteSpace($clean)) { $targetPaths.Add($clean) }
            }
        }
    } else {
        foreach ($s in @(& git status --porcelain --untracked-files=all)) {
            if ([string]::IsNullOrWhiteSpace($s) -or $s.Length -lt 4) { continue }
            $p = $s.Substring(3).Trim()
            if ($p -match ' -> ') { $p = ($p -split ' -> ')[-1] }
            $p = ($p.Trim('"').Replace('\', '/') -replace '^\./', '')
            if (-not [string]::IsNullOrWhiteSpace($p)) { $targetPaths.Add($p) }
        }
    }
    $uniqueStage = @($targetPaths | Sort-Object -Unique)

    $scanArgs = @("-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $PSScriptRoot "test-sensitive-words.ps1"))
    if ($uniqueStage.Count -gt 0) {
        $scanArgs += "-Paths"
        $scanArgs += ($uniqueStage -join ',')
    }
    $scanOut = & powershell @scanArgs
    if ($LASTEXITCODE -ne 0) {
        Write-Output ($scanOut -join "`n")
        exit $LASTEXITCODE
    }
    $summaryLines.Add("4. Sensitive: PASS ($($uniqueStage.Count) file(s))")

    # 5. Guard against foreign staged files and commit explicitly
    $preStaged = @(& git diff --cached --name-only | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    $foreignStaged = @($preStaged | Where-Object { $uniqueStage -notcontains $_.Replace('\', '/') })
    if ($foreignStaged.Count -gt 0) {
        Write-Output "[phase-closeout] FAIL foreign staged files detected: $($foreignStaged -join ', ')"
        exit 1
    }

    $commitHash = "dry-run"
    if ($uniqueStage.Count -eq 0) {
        $summaryLines.Add("5. Commit: skipped (0 changed files)")
    } elseif ($DryRun) {
        $summaryLines.Add("5. Commit: dry-run ($($uniqueStage.Count) file(s))")
    } else {
        & git add -- @uniqueStage
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        & git commit -m $CommitMessage -- @uniqueStage
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        $commitHash = (& git rev-parse --short HEAD).Trim()
        $summaryLines.Add("5. Commit: $commitHash ($($uniqueStage.Count) file(s))")

        if (-not $canReuseCache -and $cachedRecord) {
            $cachedRecord.commit = (& git rev-parse HEAD).Trim()
            $dir = Split-Path -Parent $cacheFile
            if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
            $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
            [System.IO.File]::WriteAllText($cacheFile, ($cachedRecord | ConvertTo-Json -Depth 4) + "`n", $utf8NoBom)
        }
    }

    # 6. Mark progress plan [x] only after all checks & commit succeed
    $resolvedPlan = $PlanPath
    if ([string]::IsNullOrWhiteSpace($resolvedPlan)) {
        $candidates = @(Get-ChildItem -Path (Join-Path $repoRoot ".local-plans") -Filter "*PHASES*.md" -ErrorAction SilentlyContinue)
        if ($candidates.Count -eq 1) { $resolvedPlan = $candidates[0].FullName }
    } elseif (-not [System.IO.Path]::IsPathRooted($resolvedPlan)) {
        $resolvedPlan = Join-Path $repoRoot $resolvedPlan
    }

    if (-not [string]::IsNullOrWhiteSpace($resolvedPlan) -and (Test-Path -LiteralPath $resolvedPlan -PathType Leaf)) {
        $escapedPhase = [regex]::Escape($Phase)
        $lines = [System.IO.File]::ReadAllLines($resolvedPlan, [System.Text.Encoding]::UTF8)
        $updated = $false
        for ($i = 0; $i -lt $lines.Length; $i++) {
            if ($lines[$i] -match "^(\s*-\s*)\[ \](\s*.*$escapedPhase.*)$") {
                $lines[$i] = $Matches[1] + "[x]" + $Matches[2]
                $updated = $true
                break
            }
        }
        if ($updated -and -not $DryRun) {
            [System.IO.File]::WriteAllLines($resolvedPlan, $lines, (New-Object System.Text.UTF8Encoding($false)))
            $summaryLines.Add("6. Plan: marked [x] for $Phase")
        } elseif ($updated) {
            $summaryLines.Add("6. Plan: dry-run would mark [x] for $Phase")
        } else {
            $summaryLines.Add("6. Plan: no unchecked entry matched $Phase")
        }
    } else {
        $summaryLines.Add("6. Plan: none")
    }

    foreach ($line in ($summaryLines | Select-Object -First 10)) {
        Write-Output $line
    }
    exit 0
} finally {
    Pop-Location
}
