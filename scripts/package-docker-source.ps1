param(
    [Parameter(Mandatory = $true)]
    [string]$Output,
    [switch]$IncludeWorkspaceEnv
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$sourcePath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\')
$imageRoot = Join-Path $sourcePath 'core/src/gameConfig/seed_images_named'
foreach ($entry in Get-ChildItem -LiteralPath $imageRoot -Force) {
    if (-not $entry.PSIsContainer -or $entry.Name -notin @('seed_images', 'mutant', 'illustratedLevel')) {
        throw "Unexpected legacy image input: $($entry.Name)"
    }
}
$outputPath = [System.IO.Path]::GetFullPath($Output)
$outputDirectory = [System.IO.Path]::GetDirectoryName($outputPath)
if (-not [System.IO.Directory]::Exists($outputDirectory)) {
    [System.IO.Directory]::CreateDirectory($outputDirectory) | Out-Null
}

$rootFiles = @(
    '.dockerignore', '.env.example', 'DEPLOY.md', 'NAS一体化部署说明.md',
    '当前赛季活动说明.md', '极速务农与休闲娱乐说明.md', '升级说明_网络会话与活动同步_20260930.md',
    'docker-compose.yml', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
    'V4_ARCHITECTURE.md', 'PACKAGE-MANIFEST-SVIP-20261001.json',
    'PACKAGE-MANIFEST-AUTOSTEAL-GAP-20261010.json',
    '更新说明-牧场接入-20261117.md'
)
$includedDirectories = @('core', 'web', 'napcat', 'yyb-go', 'scripts')
$files = [System.Collections.Generic.List[System.IO.FileInfo]]::new()
$imageHashes = [System.Collections.Generic.Dictionary[string, string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$imageAliases = [System.Collections.Generic.Dictionary[string, string]]::new([System.StringComparer]::Ordinal)

foreach ($relative in $rootFiles) {
    $filePath = Join-Path $sourcePath $relative
    if (-not [System.IO.File]::Exists($filePath)) {
        throw "Missing Docker package input: $relative"
    }
    $files.Add((Get-Item -LiteralPath $filePath))
}

foreach ($directory in $includedDirectories) {
    $directoryPath = Join-Path $sourcePath $directory
    if (-not [System.IO.Directory]::Exists($directoryPath)) {
        throw "Missing Docker package directory: $directory"
    }
    foreach ($file in Get-ChildItem -LiteralPath $directoryPath -Recurse -File -Force | Sort-Object FullName) {
        $relative = $file.FullName.Substring($sourcePath.Length + 1).Replace('\', '/')
        $segments = $relative.Split('/')
        if ($segments -contains 'node_modules' -or $segments -contains '.git') { continue }
        if ($segments -contains 'dist' -or $segments -contains 'coverage' -or $segments -contains '.nyc_output') { continue }
        if ($segments -contains '_diagnostics' -or $segments -contains '_backups' -or $segments -contains '.ts-build-runtime') { continue }
        if ($relative.StartsWith('core/data/') -or $relative.StartsWith('yyb-go/resource/db/')) { continue }
        if ($relative -eq 'web/stats.html') { continue }
        if ($file.Extension -in @('.zip', '.log', '.tsbuildinfo')) { continue }
        if ($file.Name -like '.env.*' -and $file.Name -ne '.env.example') { continue }

        if ($relative.StartsWith('core/src/gameConfig/seed_images_named/') -and $file.Extension -ieq '.png') {
            $assetRelative = $relative.Substring('core/src/gameConfig/'.Length)
            $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
            if ($imageHashes.ContainsKey($hash)) {
                $imageAliases.Add($assetRelative, $imageHashes[$hash])
                continue
            }
            $imageHashes.Add($hash, $assetRelative)
        }

        $files.Add($file)
    }
}

$uniqueFiles = @($files | Sort-Object FullName -Unique)
$fileStream = [System.IO.File]::Open($outputPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
$archive = [System.IO.Compression.ZipArchive]::new(
    $fileStream,
    [System.IO.Compression.ZipArchiveMode]::Create,
    $false,
    [System.Text.Encoding]::UTF8
)

try {
    foreach ($file in $uniqueFiles) {
        $relative = $file.FullName.Substring($sourcePath.Length + 1).Replace('\', '/')
        $entry = $archive.CreateEntry($relative, [System.IO.Compression.CompressionLevel]::Optimal)
        $entry.LastWriteTime = $file.LastWriteTime
        $inputStream = [System.IO.File]::OpenRead($file.FullName)
        $entryStream = $entry.Open()
        try {
            $inputStream.CopyTo($entryStream)
        }
        finally {
            $entryStream.Dispose()
            $inputStream.Dispose()
        }
    }

    if ($imageAliases.Count -gt 0) {
        $aliasMap = [ordered]@{}
        foreach ($alias in ($imageAliases.Keys | Sort-Object)) {
            $aliasMap[$alias] = $imageAliases[$alias]
        }
        $manifest = [ordered]@{ version = 1; aliases = $aliasMap } | ConvertTo-Json -Depth 4 -Compress
        $manifestBytes = [System.Text.Encoding]::UTF8.GetBytes($manifest)
        $manifestEntry = $archive.CreateEntry('core/src/gameConfig/.image-aliases.json', [System.IO.Compression.CompressionLevel]::Optimal)
        $manifestStream = $manifestEntry.Open()
        try {
            $manifestStream.Write($manifestBytes, 0, $manifestBytes.Length)
        }
        finally {
            $manifestStream.Dispose()
        }
    }

    # Compose requires a root .env. Use the workspace values only when the
    # caller explicitly requests a directly usable deployment package.
    $envTemplatePath = Join-Path $sourcePath $(if ($IncludeWorkspaceEnv) { '.env' } else { '.env.example' })
    if (-not [System.IO.File]::Exists($envTemplatePath)) {
        throw "Missing environment file: $envTemplatePath"
    }
    $envEntry = $archive.CreateEntry('.env', [System.IO.Compression.CompressionLevel]::Optimal)
    $envInputStream = [System.IO.File]::OpenRead($envTemplatePath)
    $envEntryStream = $envEntry.Open()
    try {
        $envInputStream.CopyTo($envEntryStream)
    }
    finally {
        $envEntryStream.Dispose()
        $envInputStream.Dispose()
    }
}
finally {
    $archive.Dispose()
    $fileStream.Dispose()
}

$outputItem = Get-Item -LiteralPath $outputPath
[pscustomobject]@{
    Path = $outputItem.FullName
    Bytes = $outputItem.Length
    MB = [math]::Round($outputItem.Length / 1MB, 2)
    Files = $uniqueFiles.Count
    ImageAliases = $imageAliases.Count
    SHA256 = (Get-FileHash -LiteralPath $outputPath -Algorithm SHA256).Hash
} | ConvertTo-Json
