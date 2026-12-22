param(
    [string]$ProjectName = "bharat-frontiers",
    [string]$Branch = "bf-preview-2026-12-22",
    [switch]$StageOnly
)

$ErrorActionPreference = "Stop"
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$stageDir = Join-Path $repoRoot ".pages-preview-deploy"

Push-Location $repoRoot
try {
    $gitRoot = (& git rev-parse --show-toplevel).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "This script must run inside a Git working tree."
    }

    $gitRoot = [System.IO.Path]::GetFullPath($gitRoot)
    if ($gitRoot -ne $repoRoot) {
        throw "Unexpected repository root. Refusing to stage files."
    }

    if (-not (Test-Path (Join-Path $repoRoot "functions") -PathType Container)) {
        throw "The Pages functions directory is missing. Refusing to deploy without Functions."
    }

    # Only tracked, allowlisted website assets are copied. Untracked local files
    # (including database exports/backups) are never included in the staging tree.
    $publicDirectories = @(
        "Admin", "Articles", "Assets", "Data",
        "Digital-Edition", "Images", "Pages"
    )
    $publicRootFiles = @("index.html", "script.js", "style.css")
    $allowedExtensions = @(
        ".html", ".js", ".css", ".json", ".png",
        ".jpg", ".jpeg", ".webp", ".svg", ".pdf", ".ico"
    )

    if (Test-Path $stageDir) {
        Remove-Item -LiteralPath $stageDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $stageDir | Out-Null

    $trackedFiles = @(& git ls-files)
    if ($LASTEXITCODE -ne 0 -or $trackedFiles.Count -eq 0) {
        throw "Unable to enumerate tracked files. Refusing to deploy."
    }

    $copied = 0
    foreach ($relativePath in $trackedFiles) {
        $normalized = $relativePath.Replace("\", "/")
        $isAllowedRootFile = $publicRootFiles -contains $normalized
        $isAllowedDirectory = $false

        foreach ($directory in $publicDirectories) {
            if ($normalized.StartsWith("$directory/", [System.StringComparison]::OrdinalIgnoreCase)) {
                $isAllowedDirectory = $true
                break
            }
        }

        if (-not ($isAllowedRootFile -or $isAllowedDirectory)) {
            continue
        }

        $extension = [System.IO.Path]::GetExtension($normalized).ToLowerInvariant()
        if ($allowedExtensions -notcontains $extension) {
            continue
        }

        $sourcePath = Join-Path $repoRoot ($normalized.Replace("/", [System.IO.Path]::DirectorySeparatorChar))
        if (-not (Test-Path $sourcePath -PathType Leaf)) {
            throw "Tracked public asset is missing: $normalized"
        }

        $destinationPath = Join-Path $stageDir ($normalized.Replace("/", [System.IO.Path]::DirectorySeparatorChar))
        $destinationParent = Split-Path -Parent $destinationPath
        if (-not (Test-Path $destinationParent)) {
            New-Item -ItemType Directory -Path $destinationParent -Force | Out-Null
        }

        Copy-Item -LiteralPath $sourcePath -Destination $destinationPath
        $copied++
    }

    if ($copied -eq 0 -or -not (Test-Path (Join-Path $stageDir "index.html"))) {
        throw "Staging validation failed: no website root index was copied."
    }

    $sqlFiles = @(Get-ChildItem -LiteralPath $stageDir -Recurse -File | Where-Object { $_.Extension -match "^\.sql$" })
    if ($sqlFiles.Count -gt 0) {
        throw "Staging validation failed: SQL files must never be deployed."
    }

    Write-Host "Staged $copied tracked public assets in: $stageDir"
    Write-Host "Pages Functions will be bundled from the repository functions/ directory."
    Write-Host "Staged files:"
    Get-ChildItem -LiteralPath $stageDir -Recurse -File | ForEach-Object {
        Write-Host (" - " + $_.FullName.Substring($stageDir.Length + 1))
    }

    if ($StageOnly) {
        Write-Host "Stage-only mode: no Cloudflare deployment was started."
        return
    }

    Write-Host "Deploying Preview branch '$Branch' for project '$ProjectName'."
    & npx wrangler pages deploy $stageDir --project-name $ProjectName --branch $Branch
    if ($LASTEXITCODE -ne 0) {
        throw "Wrangler deployment failed with exit code $LASTEXITCODE."
    }
}
finally {
    Pop-Location
}
