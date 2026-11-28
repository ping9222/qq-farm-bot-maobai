param(
    [string]$OutputName = "正式版1.0.1_护主犬自动领取时间修复_Docker完整包_20261026.zip"
)

$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if ([IO.Path]::GetFileName($OutputName) -ne $OutputName) { throw 'OutputName must be a file name, not a path' }
$out = Join-Path $root $OutputName
if (Test-Path $out) { throw "output already exists: $out" }

$tarArgs = @(
    '-a', '-c', '-f', $out, '-C', $root,
    '--exclude=*.zip', '--exclude=*.exe', '--exclude=*.log', '--exclude=*.tmp', '--exclude=*.tsbuildinfo',
    '--exclude=node_modules', '--exclude=*/node_modules',
    '--exclude=dist', '--exclude=*/dist', '--exclude=data', '--exclude=*/data',
    '--exclude=_diagnostics', '--exclude=_open_source', '--exclude=_old_release_1.14.0.1_compare',
    '--exclude=coverage', '--exclude=.nyc_output', '--exclude=.v4-upgrade-test-data', '--exclude=.napcat-config-demo-data',
    '--exclude=docker-env-repair-20261001', '--exclude=farm-docker-package-20260930-r2',
    '--exclude=_backups', '--exclude=.tmp-yaml-check', '--exclude=yyb-go/resource/db',
    '--exclude=NAS部署包', '--exclude=NAS独立部署包', '--exclude=NAS独立部署包_20261123',
    '--exclude=NAS独立部署包_20261123_final', '--exclude=NAS独立部署包_20261123_修复版',
    '--exclude=NapCat-M_v4.18.44_NAS升级包', '--exclude=nas-deploy',
    '--exclude=正式版1.0.1_宠物资源与秋季活动自动化_Docker部署包_20261002',
    '--exclude=正式版1.0.1_好友黑名单名称头像修复_Docker部署包_20261003',
    '--exclude=正式版1.0.1_护主犬检测节奏优化_Docker部署包_20261006',
    '--exclude=正式版1.0.1_活动同步与会话隔离修复_Docker部署包_已补.env_20261001',
    '--exclude=正式版1.0.1_极速务农熔断修复_Docker部署包_20261006',
    '.'
)
& tar @tarArgs
if ($LASTEXITCODE -ne 0) { throw "archive creation failed with exit code $LASTEXITCODE" }

$entries = @(tar -tf $out)
$required = @(
    '.env',
    'docker-compose.yml',
    'core/Dockerfile',
    'core/src/services/dog-skill-gifts-auto.js',
    'core/src/core/worker.js',
    'web/src/views/DogView.vue',
    'yyb-go/go.mod'
)
$missing = @($required | Where-Object { $_ -notin $entries -and "./$_" -notin $entries })
if ($missing.Count -gt 0) { throw "archive missing: $($missing -join ', ')" }

[pscustomobject]@{
    Path = $out
    SizeMB = [math]::Round((Get-Item $out).Length / 1MB, 2)
    Entries = $entries.Count
    HasEnv = ($entries -contains '.env' -or $entries -contains './.env')
    HasAutoClaimService = ($entries -contains 'core/src/services/dog-skill-gifts-auto.js' -or $entries -contains './core/src/services/dog-skill-gifts-auto.js')
} | Format-List
