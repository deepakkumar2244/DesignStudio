[CmdletBinding()]
param([string]$StagedPayload = '')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$installer = Join-Path $root 'dist\DesignStudio-Setup-x64.exe'
if (-not $StagedPayload -and (Get-Item -LiteralPath $installer).VersionInfo.FileVersion -eq '0.2.0') { throw 'Build the updated installer before testing.' }
$test = Join-Path $root ('.data\model-smoke-' + [Guid]::NewGuid().ToString('N'))
$app = if ($StagedPayload) { (Resolve-Path -LiteralPath $StagedPayload).Path } else { Join-Path $test 'App' }
$data = Join-Path $test 'Data'
[IO.Directory]::CreateDirectory($data) | Out-Null
$marker = Join-Path $data 'design.keep'
[IO.File]::WriteAllText($marker, 'retain data')
$pnpm = (Get-Command pnpm.cmd -CommandType Application | Select-Object -First 1).Source
$apiBase = 'http://127.0.0.1:18429'
$webBase = 'http://127.0.0.1:18428'
$ports = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
if ($ports.GetActiveTcpListeners() | Where-Object { $_.Port -in 18428,18429 }) {
    throw 'Test ports in use; no existing service was stopped.'
}
$settings = @{
    DESIGNSTUDIO_INSTALL_TEST = '1'; DESIGNSTUDIO_DATA_DIR = $data
    DS_MODEL_REGISTRY = (Join-Path $app 'ai\models.registry.json')
    DS_MODELS_DIR = (Join-Path $data 'models')
    DS_AI_JOBS_DIR = (Join-Path $data 'jobs')
    AI_JOB_BACKEND = 'inline'; AI_ALLOW_MOCK = 'false'
    CORS_ORIGINS = ('["' + $webBase + '"]'); CORS_ORIGIN_REGEX = '^$'
    NEXT_DIST_DIR = '.next-release'; NEXT_TELEMETRY_DISABLED = '1'; NODE_ENV = 'production'
    PW_INSTALLED_MODEL_TEST = '1'; PW_CHANNEL = 'msedge'
    PW_BASE_URL = $webBase; PW_INSTALLED_API = $apiBase
}
$previous = @{}
foreach ($key in $settings.Keys) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
    [Environment]::SetEnvironmentVariable($key, $settings[$key], 'Process')
}
$api = $null
$web = $null
try {
    if (-not $StagedPayload) {
        Write-Host "Installing test copy: $app"
        $setup = Start-Process -FilePath $installer -ArgumentList "/S /D=$app" -WindowStyle Hidden -Wait -PassThru
        if ($setup.ExitCode -ne 0) { throw "Installer exited $($setup.ExitCode)" }
    }
    $bootstrap = Join-Path $test 'smoke_bootstrap.py'
    [IO.File]::WriteAllLines($bootstrap, [string[]]@(
        'import os, sys, uvicorn', 'sys.path.insert(0, os.getcwd())', 'import desktop_api',
        'desktop_api.WEB_ORIGIN = b"http://127.0.0.1:18428"',
        'desktop_api.API_HOST = b"127.0.0.1:18429"',
        'uvicorn.run(desktop_api.desktop_app, host="127.0.0.1", port=18429, access_log=False)'
    ))
    $api = Start-Process -FilePath (Join-Path $app 'python\python.exe') -WorkingDirectory (Join-Path $app 'api') -ArgumentList ('-B -s "' + $bootstrap + '"') -RedirectStandardOutput (Join-Path $test 'api.out.txt') -RedirectStandardError (Join-Path $test 'api.err.txt') -WindowStyle Hidden -PassThru
    $web = Start-Process -FilePath (Join-Path $app 'node\node.exe') -WorkingDirectory (Join-Path $app 'web') -ArgumentList 'node_modules\next\dist\bin\next start -H 127.0.0.1 -p 18428' -RedirectStandardOutput (Join-Path $test 'web.out.txt') -RedirectStandardError (Join-Path $test 'web.err.txt') -WindowStyle Hidden -PassThru
    $ready = $false
    for ($trial = 0; $trial -lt 45; $trial++) {
        if ($api.HasExited -or $web.HasExited) { break }
        try {
            $null = Invoke-RestMethod -Uri ($apiBase + '/desktop/models') -TimeoutSec 2
            $null = Invoke-WebRequest -UseBasicParsing -Uri ($webBase + '/editor/new') -TimeoutSec 2
            $ready = $true
            break
        } catch { Start-Sleep -Milliseconds 350 }
    }
    if (-not $ready) {
        Get-Content -LiteralPath (Join-Path $test 'api.err.txt'), (Join-Path $test 'web.err.txt')
        throw 'The packaged test services did not start.'
    }
    Push-Location -LiteralPath $root
    try {
        & $pnpm --filter web exec playwright test desktop-models.spec.ts
        if ($LASTEXITCODE -ne 0) { throw 'Installed editor model smoke test failed.' }
        & (Join-Path $app 'python\python.exe') -B -s (Join-Path $app 'scripts\download_models.py') --target server --verify u2netp yunet-face
        if ($LASTEXITCODE -ne 0) { throw 'Local file checksum validation failed.' }
        foreach ($relativePath in @('u2netp\u2netp.onnx','face_detection_yunet_2023mar.onnx')) {
            if (-not (Test-Path -LiteralPath (Join-Path $settings.DS_MODELS_DIR $relativePath))) { throw "No local file: $relativePath" }
        }
    } finally { Pop-Location }
} finally {
    foreach ($process in @($api,$web)) {
        if ($null -ne $process -and -not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
    }
    $uninstaller = Join-Path $app 'Uninstall.exe'
    if (-not $StagedPayload -and (Test-Path -LiteralPath $uninstaller)) {
        $uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
        if ($uninstall.ExitCode -ne 0 -or (Test-Path -LiteralPath (Join-Path $app 'DesignStudio.exe'))) { throw 'Isolated uninstall failed.' }
        if (-not (Test-Path -LiteralPath $marker)) { throw 'Uninstall did not retain test user data.' }
    }
    foreach ($key in $settings.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
}
Write-Host 'PASS: packaged Windows editor, in-place download, verified weights, and local AI inference.'
if (-not $StagedPayload) { Write-Host 'PASS: uninstall preserved local data.' }

