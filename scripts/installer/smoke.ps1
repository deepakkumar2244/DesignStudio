[CmdletBinding()]
param([string]$Installer = '')

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
if (-not $Installer) { $Installer = Join-Path $root 'dist\DesignStudio-Setup-x64.exe' }
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$test = Join-Path $root ('.data\installer-smoke-' + [Guid]::NewGuid().ToString('N'))
$app = Join-Path $test 'App'
$data = Join-Path $test 'Data'
[IO.Directory]::CreateDirectory($data) | Out-Null
$preserved = Join-Path $data 'design.keep'
[IO.File]::WriteAllText($preserved,'test data must survive uninstall')
$settings = @{ 'DESIGNSTUDIO_INSTALL_TEST' = '1'; 'DESIGNSTUDIO_DATA_DIR' = $data }
$previous = @{}
foreach($key in $settings.Keys) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
    [Environment]::SetEnvironmentVariable($key,$settings[$key],'Process')
}
try {
    $ports = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    if ($ports.GetActiveTcpListeners() | Where-Object { $_.Port -in 18418,18419 }) {
        throw 'Release ports are already in use; existing services were left running.'
    }
    Write-Host "Installing isolated release under $app"
    # NSIS requires /D= to be the final argument and not enclosed in quotes.
    $setup = Start-Process -FilePath $Installer -ArgumentList "/S /D=$app" -WindowStyle Hidden -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "Installer failed with code $($setup.ExitCode)" }
    foreach ($item in @('DesignStudio.exe','Uninstall.exe','api\desktop_models.py','licenses\Node-LICENSE.txt','licenses\Python-LICENSE.txt','python\python.exe','node\node.exe')) {
        if (-not (Test-Path -LiteralPath (Join-Path $app $item) -PathType Leaf)) { throw "Installed release is missing $item" }
    }
    Write-Host 'Starting native launcher and verifying loopback web + Python + AI catalog...'
    $launch = Start-Process -FilePath (Join-Path $app 'DesignStudio.exe') -ArgumentList '--check' -WindowStyle Hidden -Wait -PassThru
    $log = Get-Content -LiteralPath (Join-Path $data 'logs\startup.txt') -Raw
    if ($launch.ExitCode -ne 0 -or $log -notlike 'Ready:*') {
        Get-Content -LiteralPath (Join-Path $data 'logs\api.err.log'),(Join-Path $data 'logs\web.err.log') -ErrorAction SilentlyContinue
        throw "Installed app startup failed: $log"
    }
    Write-Host $log.Trim()
    $env:DS_MODEL_REGISTRY = Join-Path $app 'ai\models.registry.json'
    $env:DS_MODELS_DIR = Join-Path $data 'models'
    $report = & (Join-Path $app 'python\python.exe') -s -B (Join-Path $app 'scripts\download_models.py') --target server --list
    if ($LASTEXITCODE -ne 0 -or -not ($report -match 'birefnet-lite-fp32.+verified')) { throw 'The installed model downloader did not read the local registry.' }
    Write-Host 'Installed model downloader opened the bundled license registry; no weights downloaded.'
    if ($ports.GetActiveTcpListeners() | Where-Object { $_.Port -in 18418,18419 }) { throw 'Temporary app ports were not released.' }
    Write-Host 'Testing isolated uninstaller...'
    $uninstall = Start-Process -FilePath (Join-Path $app 'Uninstall.exe') -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
    if ($uninstall.ExitCode -ne 0) { throw "Uninstaller failed with code $($uninstall.ExitCode)" }
    if (Test-Path -LiteralPath (Join-Path $app 'DesignStudio.exe')) { throw 'The uninstaller did not remove the application.' }
    if (-not (Test-Path -LiteralPath $preserved)) { throw 'The uninstaller removed test user data.' }
    if ((Get-Content -LiteralPath $preserved -Raw) -ne 'test data must survive uninstall') { throw 'The uninstaller changed test user data.' }
    Write-Host 'PASS: x64 installation, application startup, local model catalog, shutdown, and uninstall with preserved data.'
} finally {
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process') }
}

