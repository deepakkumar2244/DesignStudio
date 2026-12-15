[CmdletBinding()]
param([switch]$UseExistingWebBundle)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$web = Join-Path $root 'apps\web'
$api = Join-Path $root 'apps\api'
$dist = Join-Path $root 'dist'
$cache = Join-Path $root '.data\installer-tools'
$work = Join-Path $root ('.data\windows-package-' + [Guid]::NewGuid().ToString('N'))
$payload = Join-Path $work 'payload'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$pnpm = (Get-Command pnpm.cmd -CommandType Application | Select-Object -First 1).Source
$python = Join-Path $api '.venv\Scripts\python.exe'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$nsis = Join-Path $cache 'nsis-3.11\makensis.exe'
$release = Join-Path $web '.next-release'
$ErrorActionPreference = 'Stop'

function Require-Path([string]$path) {
    if (-not (Test-Path -LiteralPath $path)) { throw "Required file or directory not found: $path" }
}
function Make-Directory([string]$path) {
    [IO.Directory]::CreateDirectory($path) | Out-Null
}
function Copy-Tree([string]$source,[string]$dest,[string[]]$exclude = @()) {
    Require-Path $source
    Make-Directory $dest
    $arguments = @($source,$dest,'/E','/XJ','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS','/NP') + $exclude
    & "$env:SystemRoot\System32\robocopy.exe" @arguments | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Could not copy '$source' to '$dest' (robocopy $LASTEXITCODE)." }
}
function Ensure-Download([string]$url,[string]$destination) {
    if (Test-Path -LiteralPath $destination) { return }
    $tmp = $destination + '.part'
    & curl.exe -fLsS --max-time 90 $url -o $tmp
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $url" }
    Move-Item -LiteralPath $tmp -Destination $destination -Force
}

Make-Directory $dist
Make-Directory $cache
Make-Directory $payload
Require-Path $python
Require-Path $compiler
& $node -p 'process.arch'
if ((& $node -p 'process.arch').Trim() -ne 'x64') { throw 'The bundled Node.exe must be x64.' }
$basePython = (& $python -c 'import sys; print(sys.base_prefix)').Trim()
if ($LASTEXITCODE -ne 0 -or -not $basePython) { throw 'Could not locate the locked base Python runtime.' }
$sitePackages = Join-Path $api '.venv\Lib\site-packages'

if (-not (Test-Path -LiteralPath $nsis)) {
    $zip = Join-Path $cache 'nsis-3.11.zip'
    Ensure-Download 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.11/nsis-3.11.zip' $zip
    if ((Get-FileHash -LiteralPath $zip).Hash -ne 'C7D27F780DDB6CFFB4730138CD1591E841F4B7EDB155856901CDF5F214394FA1') {
        throw 'The official NSIS 3.11 archive did not match its published SHA-256.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $cache -Force
}
Require-Path $nsis
$nodeVersion = (& $node --version).Trim()
$nodeLicense = Join-Path $cache "node-$nodeVersion-LICENSE.txt"
Ensure-Download "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" $nodeLicense

if (-not $UseExistingWebBundle) {
    $settings = @{
        'DS_WINDOWS_BUILD' = '1'; 'NEXT_DIST_DIR' = '.next-release'
        'NEXT_PUBLIC_API_URL' = 'http://127.0.0.1:18419'; 'NEXT_TELEMETRY_DISABLED' = '1'
        'NEXT_PUBLIC_DESIGNSTUDIO_DESKTOP' = '1'
    }
    $previous = @{}
    foreach ($key in $settings.Keys) {
        $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
        [Environment]::SetEnvironmentVariable($key,$settings[$key],'Process')
    }
    Push-Location -LiteralPath $root
    try {
        & $pnpm --filter web build
        if ($LASTEXITCODE -ne 0) { throw "Next production build failed: $LASTEXITCODE" }
    } finally {
        Pop-Location
        foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process') }
    }
}

Write-Host "Staging runtime in $work"
$nodeTarget = Join-Path $payload 'node'; Make-Directory $nodeTarget
Copy-Item -LiteralPath $node -Destination (Join-Path $nodeTarget 'node.exe')
$pythonTarget = Join-Path $payload 'python'; Make-Directory $pythonTarget
foreach ($name in @('python.exe','python3.dll','python311.dll','vcruntime140.dll','vcruntime140_1.dll','LICENSE.txt')) {
    Copy-Item -LiteralPath (Join-Path $basePython $name) -Destination $pythonTarget
}
Copy-Tree (Join-Path $basePython 'DLLs') (Join-Path $pythonTarget 'DLLs')
Copy-Tree (Join-Path $basePython 'Lib') (Join-Path $pythonTarget 'Lib') @('/XD','site-packages','__pycache__','test','tests','ensurepip','idlelib','tkinter','turtledemo','/XF','*.pyc')
Copy-Tree $sitePackages (Join-Path $pythonTarget 'Lib\site-packages') @('/XD','__pycache__','test','tests','_pytest','pytest','pytest_asyncio','pip','/XF','*.pyc','*.pth')
$pythonPortable = Join-Path $pythonTarget 'python.exe'
& $pythonPortable -I -B -c 'import struct, cv2, uvicorn, onnxruntime, numpy; print(struct.calcsize(chr(80)) * 8, cv2.__version__, uvicorn.__version__, onnxruntime.__version__); assert struct.calcsize(chr(80)) == 8'
if ($LASTEXITCODE -ne 0) { throw 'The portable x64 Python runtime failed to import AI dependencies.' }

$webTarget = Join-Path $payload 'web'
Make-Directory $webTarget
Copy-Tree $release (Join-Path $webTarget '.next-release') @('/XD','cache','types','standalone','/XF','*.nft.json','trace')
Copy-Item -LiteralPath (Join-Path $web 'package.json'),(Join-Path $web 'next.config.mjs') -Destination $webTarget
& $node (Join-Path $PSScriptRoot 'materialize-dependencies.cjs') $web $webTarget
if ($LASTEXITCODE -ne 0) { throw 'Could not materialize the locked Node dependency graph.' }
Copy-Tree (Join-Path $web 'public') (Join-Path $webTarget 'public') @('/XD','models')
Make-Directory (Join-Path $webTarget 'public\models')
if (Test-Path -LiteralPath (Join-Path $webTarget 'public\models') -PathType Container) {
    if ((Get-ChildItem -LiteralPath (Join-Path $webTarget 'public\models') -File -Recurse | Measure-Object).Count -ne 0) { throw 'Model weights were unexpectedly included in the bundle.' }
}

Copy-Tree (Join-Path $api 'app') (Join-Path $payload 'api\app') @('/XD','__pycache__','/XF','*.pyc')
Copy-Tree (Join-Path $root 'workers\ai\dsai') (Join-Path $payload 'workers\ai\dsai') @('/XD','__pycache__','/XF','*.pyc')
Make-Directory (Join-Path $payload 'ai')
Make-Directory (Join-Path $payload 'scripts')
Copy-Item -LiteralPath (Join-Path $root 'ai\models.registry.json') -Destination (Join-Path $payload 'ai')
Copy-Item -LiteralPath (Join-Path $root 'scripts\download_models.py') -Destination (Join-Path $payload 'scripts')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'desktop_api.py'),(Join-Path $PSScriptRoot 'desktop_models.py') -Destination (Join-Path $payload 'api')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Start Here.txt') -Destination $payload

$licenses = Join-Path $payload 'licenses'; Make-Directory $licenses
Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $licenses 'Node-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $basePython 'LICENSE.txt') -Destination (Join-Path $licenses 'Python-LICENSE.txt')
foreach ($name in @('COPYING','COPYING.txt','License.txt')) {
    $notice = Join-Path $cache "nsis-3.11\$name"
    if (Test-Path -LiteralPath $notice) { Copy-Item -LiteralPath $notice -Destination (Join-Path $licenses 'NSIS-LICENSE.txt'); break }
}

$launcher = Join-Path $payload 'DesignStudio.exe'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$launcher" (Join-Path $PSScriptRoot 'Launcher.cs')
if ($LASTEXITCODE -ne 0) { throw "Windows launcher compilation failed: $LASTEXITCODE" }

Write-Host 'Compressing x64 installer. This may take a few minutes.'
& $nsis /V2 "/DPAYLOAD=$payload" "/DOUTPUT=$work" (Join-Path $PSScriptRoot 'installer.nsi')
if ($LASTEXITCODE -ne 0) { throw "Installer compilation failed: $LASTEXITCODE" }
$installer = Join-Path $dist 'DesignStudio-Setup-x64.exe'
Require-Path (Join-Path $work 'DesignStudio-Setup-x64.exe')
Move-Item -LiteralPath (Join-Path $work 'DesignStudio-Setup-x64.exe') -Destination $installer -Force
$hash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText((Join-Path $dist 'DesignStudio-Setup-x64.sha256.txt'), "$hash  DesignStudio-Setup-x64.exe" + [Environment]::NewLine)
Get-Item -LiteralPath $installer | Select-Object FullName,Length
Write-Host "SHA-256: $hash"

