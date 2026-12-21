<#
.SYNOPSIS
    Single-authority sensitive-word scanner for CellStudio.
.DESCRIPTION
    Defines the project's sole sensitive-word regex and evaluates target files against
    scripts/sensitive-scan-whitelist.txt. Prints up to 20 non-whitelisted hit lines and
    exits non-zero if any unwhitelisted hit is found.
#>
[CmdletBinding()]
param(
    [string[]]$Paths = @(),
    [switch]$Staged,
    [string]$SinceRef = "",
    [string]$WhitelistPath = "scripts/sensitive-scan-whitelist.txt",
    [int]$MaxLines = 20,
    [int]$TimeoutSeconds = 60
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# Single project-wide sensitive-word regex definition (do not duplicate elsewhere).
$SensitiveRegex = [regex]::new(
    '(?i)(-----BEGIN [A-Z ]*PRIVATE KEY-----|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z\-_]{30,}|sk-[A-Za-z0-9]{20,}|\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret|token)\b)',
    [System.Text.RegularExpressions.RegexOptions]::Compiled
)

$repoRoot = Split-Path -Parent $PSScriptRoot
$sw = [System.Diagnostics.Stopwatch]::StartNew()

function Load-Whitelist {
    param([string]$AbsPath)
    $pathRules = New-Object System.Collections.Generic.List[string]
    $linePatterns = New-Object System.Collections.Generic.List[regex]
    $filePatterns = New-Object System.Collections.Generic.List[object]

    if (-not (Test-Path -LiteralPath $AbsPath -PathType Leaf)) {
        return @{ PathRules = $pathRules; LinePatterns = $linePatterns; FilePatterns = $filePatterns }
    }
    foreach ($raw in (Get-Content -LiteralPath $AbsPath -Encoding UTF8)) {
        $line = $raw.Trim()
        if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) { continue }
        if ($line.StartsWith("path:")) {
            $pathRules.Add($line.Substring(5).Trim().Replace('\', '/').TrimStart('/'))
        } elseif ($line.StartsWith("pattern:")) {
            $linePatterns.Add([regex]::new($line.Substring(8).Trim(), [System.Text.RegularExpressions.RegexOptions]::IgnoreCase))
        } elseif ($line.StartsWith("file-pattern:")) {
            $body = $line.Substring(13)
            $sep = $body.IndexOf('|')
            if ($sep -gt 0) {
                $prefix = $body.Substring(0, $sep).Trim().Replace('\', '/').TrimStart('/')
                $pat = $body.Substring($sep + 1).Trim()
                $filePatterns.Add([pscustomobject]@{
                    Prefix = $prefix
                    Regex  = [regex]::new($pat, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
                })
            }
        }
    }
    return @{ PathRules = $pathRules; LinePatterns = $linePatterns; FilePatterns = $filePatterns }
}

function Test-PathWhitelisted {
    param([string]$RelPath, $Rules)
    foreach ($r in $Rules.PathRules) {
        if ($r.EndsWith("/")) {
            if ($RelPath.StartsWith($r, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
        } elseif ($RelPath.Equals($r, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $true
        }
    }
    return $false
}

function Test-LineWhitelisted {
    param([string]$RelPath, [string]$LineText, $Rules)
    foreach ($re in $Rules.LinePatterns) {
        if ($re.IsMatch($LineText)) { return $true }
    }
    foreach ($fp in $Rules.FilePatterns) {
        if ($RelPath -match $fp.Prefix -or $RelPath.StartsWith($fp.Prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            if ($fp.Regex.IsMatch($LineText)) { return $true }
        }
    }
    return $false
}

Push-Location $repoRoot
try {
    $wlAbs = if ([System.IO.Path]::IsPathRooted($WhitelistPath)) { $WhitelistPath } else { Join-Path $repoRoot $WhitelistPath }
    $rules = Load-Whitelist -AbsPath $wlAbs

    $targets = New-Object System.Collections.Generic.List[string]
    if ($Paths.Count -gt 0) {
        foreach ($entry in $Paths) {
            foreach ($p in ($entry -split ',')) {
                $clean = ($p.Trim().Replace('\', '/') -replace '^\./', '')
                if (-not [string]::IsNullOrWhiteSpace($clean)) {
                    $targets.Add($clean)
                }
            }
        }
    } elseif ($Staged) {
        $stagedFiles = @(& git diff --cached --name-only --diff-filter=ACMR)
        foreach ($f in $stagedFiles) {
            if (-not [string]::IsNullOrWhiteSpace($f)) { $targets.Add($f.Trim().Replace('\', '/')) }
        }
    } elseif (-not [string]::IsNullOrWhiteSpace($SinceRef)) {
        $diffFiles = @(& git diff --name-only --diff-filter=ACMR $SinceRef)
        foreach ($f in $diffFiles) {
            if (-not [string]::IsNullOrWhiteSpace($f)) { $targets.Add($f.Trim().Replace('\', '/')) }
        }
    } else {
        $statusLines = @(& git status --porcelain --untracked-files=all)
        foreach ($s in $statusLines) {
            if ([string]::IsNullOrWhiteSpace($s) -or $s.Length -lt 4) { continue }
            $p = $s.Substring(3).Trim()
            if ($p -match ' -> ') { $p = ($p -split ' -> ')[-1] }
            $p = $p.Trim('"').Replace('\', '/')
            if (-not [string]::IsNullOrWhiteSpace($p)) { $targets.Add($p) }
        }
    }

    $uniqueTargets = @($targets | Sort-Object -Unique)
    $hits = New-Object System.Collections.Generic.List[string]
    $whitelistedCount = 0
    $scannedCount = 0
    $binaryExts = @('.png', '.jpg', '.jpeg', '.ico', '.wasm', '.zip', '.pdf', '.woff', '.woff2', '.ttf', '.webp')

    foreach ($rel in $uniqueTargets) {
        if ($sw.Elapsed.TotalSeconds -gt $TimeoutSeconds) {
            Write-Error "[sensitive-scan] Timeout after ${TimeoutSeconds}s."
            exit 124
        }
        $abs = Join-Path $repoRoot $rel
        if (-not (Test-Path -LiteralPath $abs -PathType Leaf)) { continue }
        $ext = [System.IO.Path]::GetExtension($rel).ToLowerInvariant()
        if ($binaryExts -contains $ext) { continue }
        if (Test-PathWhitelisted -RelPath $rel -Rules $rules) {
            $whitelistedCount++
            continue
        }

        $scannedCount++
        $lineNum = 0
        foreach ($line in [System.IO.File]::ReadLines($abs, [System.Text.Encoding]::UTF8)) {
            $lineNum++
            if ($SensitiveRegex.IsMatch($line)) {
                if (Test-LineWhitelisted -RelPath $rel -LineText $line -Rules $rules) {
                    $whitelistedCount++
                } else {
                    $snippet = $line.Trim()
                    if ($snippet.Length -gt 120) { $snippet = $snippet.Substring(0, 117) + "..." }
                    $hits.Add(("{0}:{1}: {2}" -f $rel, $lineNum, $snippet))
                }
            }
        }
    }

    if ($hits.Count -gt 0) {
        $shown = [Math]::Min($hits.Count, $MaxLines)
        Write-Output ("[sensitive-scan] FAIL unwhitelisted={0} (showing {1}/{0}, whitelisted={2})" -f $hits.Count, $shown, $whitelistedCount)
        for ($i = 0; $i -lt $shown; $i++) {
            Write-Output ("  {0}" -f $hits[$i])
        }
        exit 1
    }

    Write-Output ("[sensitive-scan] PASS scanned={0} hits=0 whitelisted={1}" -f $scannedCount, $whitelistedCount)
    exit 0
} finally {
    Pop-Location
}
