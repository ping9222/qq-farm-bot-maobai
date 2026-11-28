param(
    [Parameter(Mandatory = $true)]
    [string]$Source,

    [Parameter(Mandatory = $true)]
    [string]$Output
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$sourcePath = (Resolve-Path -LiteralPath $Source).Path.TrimEnd('\')
$outputPath = [System.IO.Path]::GetFullPath($Output)
$outputDirectory = [System.IO.Path]::GetDirectoryName($outputPath)

if (-not [System.IO.Directory]::Exists($outputDirectory)) {
    [System.IO.Directory]::CreateDirectory($outputDirectory) | Out-Null
}

if ([System.IO.File]::Exists($outputPath)) {
    [System.IO.File]::Delete($outputPath)
}

$sourcePrefix = $sourcePath + '\'
$files = Get-ChildItem -LiteralPath $sourcePath -Recurse -File -Force | Where-Object {
    $relative = $_.FullName.Substring($sourcePrefix.Length).Replace('\', '/')
    $segments = $relative.Split('/')

    if ($segments -contains 'node_modules' -or $segments -contains '.git') { return $false }
    if ($_.Name -like '.env.*' -and $_.Name -ne '.env.example') { return $false }
    if ($_.Name -eq '.env.example' -and $relative -eq '.env.example') { return $true }
    if ($relative.StartsWith('data/') -or $relative.StartsWith('core/data/')) { return $false }
    if ($relative.StartsWith('yyb-go/resource/db/')) { return $false }
    if ($relative.StartsWith('web/dist/') -or $relative.StartsWith('core/dist/')) { return $false }
    if ($relative.StartsWith('.v4-upgrade-test-data/') -or $relative.StartsWith('.napcat-config-demo-data/')) { return $false }
    if ($relative -match '(^|/)(coverage|\.nyc_output)/') { return $false }
    if ($_.Extension -in @('.log', '.tsbuildinfo')) { return $false }
    if ($_.Name -like 'core-test-*.txt' -or $_.Name -like 'web-build-*.txt' -or $_.Name -like 'full-test-*.txt') { return $false }

    return $true
}

$fileStream = [System.IO.File]::Open($outputPath, [System.IO.FileMode]::CreateNew)
$archive = [System.IO.Compression.ZipArchive]::new(
    $fileStream,
    [System.IO.Compression.ZipArchiveMode]::Create,
    $false,
    [System.Text.Encoding]::UTF8
)

try {
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($sourcePrefix.Length).Replace('\', '/')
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
    Files = $files.Count
    SHA256 = (Get-FileHash -LiteralPath $outputPath -Algorithm SHA256).Hash
} | ConvertTo-Json
