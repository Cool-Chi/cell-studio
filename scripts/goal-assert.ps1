<#
.SYNOPSIS
    Verify current git and version-file state matches the baseline /goal snapshot.
.DESCRIPTION
    Compares current branch, refs/remotes/origin, git tags, and SHA-256 hashes of all
    recorded version declaration files against .local-plans/goal-snapshot.json.
    Exits non-zero on any drift.
#>
[CmdletBinding()]
param(
    [string]$SnapshotPath = ".local-plans/goal-snapshot.json"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    $targetAbs = if ([System.IO.Path]::IsPathRooted($SnapshotPath)) {
        $SnapshotPath
    } else {
        Join-Path $repoRoot $SnapshotPath
    }
    if (-not (Test-Path -LiteralPath $targetAbs -PathType Leaf)) {
        Write-Error "[goal-assert] Snapshot file not found: $SnapshotPath. Run scripts/goal-snapshot.ps1 first."
        exit 1
    }

    $snapshot = Get-Content -LiteralPath $targetAbs -Raw -Encoding UTF8 | ConvertFrom-Json
    $mismatches = New-Object System.Collections.Generic.List[string]

    $currentBranch = (& git branch --show-current).Trim()
    if ($LASTEXITCODE -ne 0) {
        $mismatches.Add("branch: failed to read current branch")
    } elseif ($currentBranch -ne [string]$snapshot.branch) {
        $mismatches.Add(("branch drifted: expected '{0}', actual '{1}'" -f $snapshot.branch, $currentBranch))
    }

    $currentOriginRefs = @{}
    $refLines = @(& git for-each-ref refs/remotes/origin --format="%(refname:short) %(objectname)")
    if ($LASTEXITCODE -ne 0) {
        $mismatches.Add("originRefs: failed to read refs/remotes/origin")
    } else {
        foreach ($line in ($refLines | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })) {
            $parts = $line.Trim() -split '\s+', 2
            if ($parts.Length -eq 2) {
                $currentOriginRefs[$parts[0]] = $parts[1]
            }
        }
        $expectedRefProps = @($snapshot.originRefs.PSObject.Properties)
        $expectedRefMap = @{}
        foreach ($prop in $expectedRefProps) {
            $expectedRefMap[$prop.Name] = [string]$prop.Value
        }
        foreach ($k in $expectedRefMap.Keys) {
            if (-not $currentOriginRefs.ContainsKey($k)) {
                $mismatches.Add("originRef missing: $k")
            } elseif ($currentOriginRefs[$k] -ne $expectedRefMap[$k]) {
                $mismatches.Add(("originRef drifted: {0} expected {1}, actual {2}" -f $k, $expectedRefMap[$k].Substring(0, 7), $currentOriginRefs[$k].Substring(0, 7)))
            }
        }
        foreach ($k in $currentOriginRefs.Keys) {
            if (-not $expectedRefMap.ContainsKey($k)) {
                $mismatches.Add("originRef added: $k")
            }
        }
    }

    $currentTags = @(& git tag --list | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object)
    $expectedTags = @($snapshot.tags | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object)
    $tagDiff = Compare-Object -ReferenceObject $expectedTags -DifferenceObject $currentTags
    foreach ($d in @($tagDiff)) {
        $op = if ($d.SideIndicator -eq "=>") { "added" } else { "removed" }
        $mismatches.Add("tag ${op}: $($d.InputObject)")
    }

    $versionProps = @($snapshot.versionFiles.PSObject.Properties)
    foreach ($prop in $versionProps) {
        $rel = $prop.Name
        $expectedHash = [string]$prop.Value
        $abs = Join-Path $repoRoot $rel
        if (-not (Test-Path -LiteralPath $abs -PathType Leaf)) {
            $mismatches.Add("versionFile missing: $rel")
            continue
        }
        $actualHash = (Get-FileHash -LiteralPath $abs -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            $mismatches.Add(("versionFile hash drifted: {0}" -f $rel))
        }
    }

    if ($mismatches.Count -gt 0) {
        Write-Output "[goal-assert] FAIL ($($mismatches.Count) mismatch(es)):"
        foreach ($m in $mismatches) {
            Write-Output "  - $m"
        }
        exit 1
    }

    Write-Output ("[goal-assert] PASS branch={0} originRefs={1} tags={2} versionFiles={3}" -f `
        $currentBranch, $currentOriginRefs.Count, $currentTags.Count, $versionProps.Count)
    exit 0
} finally {
    Pop-Location
}
