param(
    [string]$Output = (Join-Path (Split-Path $PSScriptRoot -Parent) 'GitHub源码包_猫白QQ农场_v2.0.2_助手版_20261127.zip')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression

$sourcePath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\')
$outputPath = [System.IO.Path]::GetFullPath($Output)
if ([System.IO.File]::Exists($outputPath)) {
    throw "输出文件已存在，请指定新路径：$outputPath"
}

$outputDirectory = [System.IO.Path]::GetDirectoryName($outputPath)
if (-not [System.IO.Directory]::Exists($outputDirectory)) {
    [System.IO.Directory]::CreateDirectory($outputDirectory) | Out-Null
}

$tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\')
$stage = Join-Path $tempRoot ("qqfarm-github-assistant-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$completed = $false

try {
    $rootFiles = @('.dockerignore', '.gitignore', '.env.example', 'docker-compose.yml', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'README.md')
    foreach ($name in $rootFiles) {
        $path = Join-Path $sourcePath $name
        if (-not [System.IO.File]::Exists($path)) { throw "缺少源码包文件：$name" }
        Copy-Item -LiteralPath $path -Destination (Join-Path $stage $name)
    }

    [System.IO.File]::WriteAllText(
        (Join-Path $stage 'assistant.runtime.env.example'),
        "NAPCAT_GATEWAY_TOKEN=replace-with-your-external-gateway-token`n",
        [System.Text.UTF8Encoding]::new($false)
    )

    $includedDirectories = @('core', 'web', 'yyb-go', 'scripts')
    $excludedDirectoryNames = @(
        '.git', '.impeccable', '.impeccable-shots', 'node_modules', 'dist', 'coverage', '.nyc_output',
        '_backups', '_diagnostics', '_open_source', '_old_release_1.14.0.1_compare'
    )
    foreach ($directory in $includedDirectories) {
        $directoryPath = Join-Path $sourcePath $directory
        if (-not [System.IO.Directory]::Exists($directoryPath)) { throw "缺少源码目录：$directory" }
        foreach ($file in Get-ChildItem -LiteralPath $directoryPath -Recurse -File -Force | Sort-Object FullName) {
            $relative = $file.FullName.Substring($sourcePath.Length + 1).Replace('\', '/')
            $segments = $relative.Split('/')
            if ($segments | Where-Object { $_ -in $excludedDirectoryNames }) { continue }
            if ($relative -match '^(core/data|data|yyb-go/resource/(db|avatars|qr))(/|$)') { continue }
            if ($relative -eq 'web/stats.html') { continue }
            if ($file.Name -eq '.env' -or ($file.Name -like '.env.*' -and $file.Name -ne '.env.example') -or $file.Name -like '*.runtime.env') { continue }
            if ($file.Extension -in @('.zip', '.exe', '.log', '.tsbuildinfo', '.enc')) { continue }
            if ($file.Name -like '*.db' -or $file.Name -like '*.db-*' -or $file.Name -like '*.sqlite*') { continue }
            $destination = Join-Path $stage ($relative.Replace('/', '\'))
            [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($destination)) | Out-Null
            Copy-Item -LiteralPath $file.FullName -Destination $destination
        }
    }

    $composeText = [System.IO.File]::ReadAllText((Join-Path $stage 'docker-compose.yml'))
    if ($composeText -match '(?m)^\s{2}(napcat-worker|napcat-gateway):') {
        throw '助手部署配置不应定义 NapCat 程序服务'
    }

    $fileStream = [System.IO.File]::Open($outputPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    $archive = [System.IO.Compression.ZipArchive]::new(
        $fileStream,
        [System.IO.Compression.ZipArchiveMode]::Create,
        $false,
        [System.Text.Encoding]::UTF8
    )
    try {
        foreach ($file in Get-ChildItem -LiteralPath $stage -Recurse -File | Sort-Object FullName) {
            $relative = $file.FullName.Substring($stage.Length + 1).Replace('\', '/')
            $entry = $archive.CreateEntry($relative, [System.IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = $file.LastWriteTime
            $inputStream = [System.IO.File]::OpenRead($file.FullName)
            $entryStream = $entry.Open()
            try { $inputStream.CopyTo($entryStream) }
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

    $verify = [System.IO.Compression.ZipFile]::OpenRead($outputPath)
    try {
        $entryNames = @($verify.Entries | ForEach-Object { $_.FullName.Replace('\', '/') })
        $requiredFiles = @(
            '.env.example', 'assistant.runtime.env.example', '.gitignore', 'docker-compose.yml',
            'core/package.json', 'web/src/layouts/DefaultLayout.vue', 'yyb-go/Dockerfile'
        )
        foreach ($required in $requiredFiles) {
            if ($required -notin $entryNames) { throw "源码包缺少必要文件：$required" }
        }
        foreach ($name in $entryNames) {
            $forbidden = @(
                ($name -eq '.env')
                ($name -like '.env.*' -and $name -ne '.env.example')
                ($name -like '*.runtime.env')
                ($name -match '(^|/)(node_modules|dist|quick-login-profiles|session-home|sessions)(/|$)')
                ($name -match '^(napcat|nas-deploy/napcat)(/|$)')
                ($name -match '^(core/data|data|yyb-go/resource/(db|avatars|qr))(/|$)')
                ($name -like '*.db')
                ($name -like '*.sqlite*')
                ($name -like '*.log')
                ($name -like '*.zip')
            ) -contains $true
            if ($forbidden) { throw "源码包包含不应公开的本地文件：$name" }
        }
    }
    finally { $verify.Dispose() }

    $outputItem = Get-Item -LiteralPath $outputPath
    [pscustomobject]@{
        Path = $outputItem.FullName
        Bytes = $outputItem.Length
        MiB = [math]::Round($outputItem.Length / 1MB, 2)
        Files = $entryNames.Count
        SHA256 = (Get-FileHash -LiteralPath $outputPath -Algorithm SHA256).Hash
    } | ConvertTo-Json
    $completed = $true
}
finally {
    $stagePath = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path $stagePath -Parent).TrimEnd('\') -ne $tempRoot -or (Split-Path $stagePath -Leaf) -notmatch '^qqfarm-github-assistant-[0-9a-f]{32}$') {
        throw "拒绝清理意外的临时目录：$stagePath"
    }
    Remove-Item -LiteralPath $stagePath -Recurse -Force
    if (-not $completed -and [System.IO.File]::Exists($outputPath)) {
        Remove-Item -LiteralPath $outputPath -Force
    }
}
