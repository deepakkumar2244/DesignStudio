[CmdletBinding()]
param(
    [ValidateRange(1024, 65535)][int]$WebPort = 3000,
    [ValidateRange(1024, 65535)][int]$ApiPort = 8000,
    [switch]$Setup,
    [switch]$Browser,
    [switch]$Check
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$webDir = Join-Path $root 'apps\web'
$apiDir = Join-Path $root 'apps\api'
$python = Join-Path $apiDir '.venv\Scripts\python.exe'
$next = Join-Path $webDir 'node_modules\next\dist\bin\next'
$logDir = Join-Path $root '.data\windows'
$apiOrigin = "http://127.0.0.1:$ApiPort"
$webOrigin = "http://localhost:$WebPort"
$editorUrl = "$webOrigin/editor/new"
$edgeCandidates = @(
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
)
$edge = $edgeCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
$children = [System.Collections.Generic.List[System.Diagnostics.Process]]::new()
$originalEnvironment = @{}
$launcherLock = $null

function Require-Application([string]$name) {
    $app = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $app) { throw "$name was not found on PATH. See docs\WINDOWS.md for setup." }
    return $app.Source
}

function Set-ChildEnvironment([string]$name, [string]$value) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $value, 'Process')
}

function Assert-PortFree([int]$port) {
    $any = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($any | Where-Object { $_.Port -eq $port }) {
        throw "Port $port is in use. No running process was stopped. Try -WebPort 3100 -ApiPort 8100."
    }
}

function Start-LocalService([string]$name, [string]$program, [string[]]$arguments, [string]$directory) {
    $process = Start-Process -FilePath $program -ArgumentList $arguments -WorkingDirectory $directory `
        -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir "$name.out.log") `
        -RedirectStandardError (Join-Path $logDir "$name.err.log") -PassThru
    $children.Add($process)
    return $process
}

function Wait-Endpoint([string]$url, [Diagnostics.Process]$process, [string]$name) {
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    do {
        $process.Refresh()
        if ($process.HasExited) { throw "$name stopped ($($process.ExitCode)). See $logDir\$name.err.log." }
        try {
            $request = [System.Net.HttpWebRequest]::Create($url)
            $request.Proxy = $null
            $request.Timeout = 30000
            $request.ReadWriteTimeout = 30000
            $response = $request.GetResponse()
            try {
                $reader = [System.IO.StreamReader]::new($response.GetResponseStream())
                try { $reply = $reader.ReadToEnd() } finally { $reader.Dispose() }
            } finally {
                $response.Dispose()
            }
            if ($reply) { return $reply }
        } catch [Net.WebException] {
            if ($_.Exception.Response) { $_.Exception.Response.Dispose() }
            Start-Sleep -Milliseconds 500
        }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Timed out waiting for $name. See $logDir\$name.err.log."
}

try {
    if ($WebPort -eq $ApiPort) { throw 'Web and API ports must be different.' }
    Assert-PortFree $WebPort
    Assert-PortFree $ApiPort
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    try {
        $launcherLock = [IO.File]::Open((Join-Path $logDir 'launcher.lock'), 'OpenOrCreate', 'Write', 'None')
    } catch [IO.IOException] {
        throw 'Another Windows launcher is already running for this project, or its log folder is locked.'
    }

    $node = Require-Application 'node.exe'
    if ($Setup) {
        $pnpm = Require-Application 'pnpm.cmd'
        $uv = Require-Application 'uv.exe'
        Push-Location -LiteralPath $root
        try {
            & $pnpm install --frozen-lockfile
            if ($LASTEXITCODE -ne 0) { throw 'The JavaScript dependency installation failed.' }
            & $uv sync --locked --directory $apiDir
            if ($LASTEXITCODE -ne 0) { throw 'The Python dependency installation failed.' }
        } finally {
            Pop-Location
        }
    }
    if (-not (Test-Path -LiteralPath $python -PathType Leaf) -or -not (Test-Path -LiteralPath $next -PathType Leaf)) {
        throw 'Project dependencies are missing. Run this launcher once with -Setup. See docs\WINDOWS.md.'
    }
    if ($Setup) {
        Assert-PortFree $WebPort
        Assert-PortFree $ApiPort
    }
    Set-ChildEnvironment 'NEXT_TELEMETRY_DISABLED' '1'
    Set-ChildEnvironment 'NEXT_PUBLIC_API_URL' $apiOrigin
    Set-ChildEnvironment 'NEXT_DIST_DIR' '.data/windows-next'
    Set-ChildEnvironment 'AI_JOB_BACKEND' 'inline'
    Set-ChildEnvironment 'AI_ALLOW_MOCK' 'false'
    Set-ChildEnvironment 'CORS_ORIGINS' ('["{0}"]' -f $webOrigin)
    Set-ChildEnvironment 'CORS_ORIGIN_REGEX' '^$'

    & $node (Join-Path $webDir 'scripts\copy-ort.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the bundled ONNX browser runtime.' }

    Write-Host 'Starting the local AI service...'
    $api = Start-LocalService 'api' $python @('-m','uvicorn','app.main:app','--host','127.0.0.1','--port',$ApiPort) $apiDir
    $health = Wait-Endpoint "$apiOrigin/health" $api 'api' | ConvertFrom-Json
    if ($health.status -ne 'ok') { throw 'The AI service returned an unexpected health result.' }

    Write-Host 'Starting the editor. The first launch can take a minute...'
    $web = Start-LocalService 'web' $node @(('"{0}"' -f $next),'dev','-H','127.0.0.1','-p',$WebPort) $webDir
    $page = Wait-Endpoint $editorUrl $web 'web'
    if ($page -notmatch 'DesignStudio') { throw 'The editor returned unexpected content.' }
    $pipelines = Wait-Endpoint "$apiOrigin/ai/pipelines" $api 'api' | ConvertFrom-Json
    $tools = @($pipelines | Where-Object { -not $_.mock })
    if ($tools.Count -lt 1) { throw 'The AI service did not register any production pipelines.' }

    Write-Host "Ready: $editorUrl (local AI: $($tools.Count) registered tools)"
    if (-not $Check) {
        if ($edge -and -not $Browser) {
            Start-Process -FilePath $edge -ArgumentList "--app=$editorUrl"
        } else {
            Start-Process $editorUrl
        }
        Write-Host 'Keep this window open. Press Ctrl+C here to stop the editor and local AI.'
        while (-not $api.HasExited -and -not $web.HasExited) { Start-Sleep -Seconds 1 }
        throw "A local service stopped unexpectedly. See $logDir."
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    foreach ($child in $children) {
        $child.Refresh()
        if (-not $child.HasExited) {
            # Stop only services created by this invocation and their child processes.
            & "$env:SystemRoot\System32\taskkill.exe" /PID $child.Id /T /F 2>$null | Out-Null
        }
        $child.Dispose()
    }
    if ($launcherLock) { $launcherLock.Dispose() }
    foreach ($key in $originalEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($key, $originalEnvironment[$key], 'Process')
    }
}

