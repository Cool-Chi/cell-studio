<#
.SYNOPSIS
    Capture baseline git and version-file snapshot before a /goal run.
.DESCRIPTION
    Records current branch, all refs/remotes/origin refs, git tag list, and SHA-256
    hashes of all 7 version declaration files into .local-plans/goal-snapshot.json.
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
    $branch = (& git branch --show-current).Trim()
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($branch)) {
        Write-Error "[goal-snapshot] Failed to determine current branch."
        exit 1
    }

    $originRefs = [ordered]@{}
    $refLines = @(& git for-each-ref refs/remotes/origin --format="%(refname:short) %(objectname)")
    if ($LASTEXITCODE -ne 0) {
        Write-Error "[goal-snapshot] Failed to read refs/remotes/origin."
        exit 1
    }
    foreach ($line in ($refLines | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object)) {
        $parts = $line.Trim() -split '\s+', 2
        if ($parts.Length -eq 2) {
            $originRefs[$parts[0]] = $parts[1]
        }
    }

    $tags = @(& git tag --list | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object)
    if ($LASTEXITCODE -ne 0) {
        Write-Error "[goal-snapshot] Failed to read git tag list."
        exit 1
    }

    $versionRelPaths = @(
        "package.json",
        "vite.config.ts",
        "src/hooks/appVersionController.ts",
        "tests/hooks/appVersionController.test.ts",
        "CITATION.cff",
        "PROJECT_STATE.md",
        "CHANGELOG.md"
    )
    $versionHashes = [ordered]@{}
    foreach ($rel in $versionRelPaths) {
        $abs = Join-Path $repoRoot $rel
        if (-not (Test-Path -LiteralPath $abs -PathType Leaf)) {
            Write-Error "[goal-snapshot] Missing version declaration file: $rel"
            exit 1
        }
        $versionHashes[$rel] = (Get-FileHash -LiteralPath $abs -Algorithm SHA256).Hash.ToLowerInvariant()
    }

    $snapshot = [ordered]@{
        schemaVersion = 1
        createdAt     = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        branch        = $branch
        originRefs    = $originRefs
        tags          = $tags
        versionFiles  = $versionHashes
    }

    $targetAbs = if ([System.IO.Path]::IsPathRooted($SnapshotPath)) {
        $SnapshotPath
    } else {
        Join-Path $repoRoot $SnapshotPath
    }
    $targetDir = Split-Path -Parent $targetAbs
    if ($targetDir -and -not (Test-Path -LiteralPath $targetDir)) {
        New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
    }

    $json = $snapshot | ConvertTo-Json -Depth 6
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($targetAbs, $json + "`n", $utf8NoBom)

    Write-Output ("[goal-snapshot] OK branch={0} originRefs={1} tags={2} versionFiles={3} -> {4}" -f `
        $branch, $originRefs.Count, $tags.Count, $versionHashes.Count, $SnapshotPath)
    exit 0
} finally {
    Pop-Location
}
