param(
    [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$backend = Join-Path $root "backend"
$frontend = Join-Path $root "frontend"
$venvPython = Join-Path $backend ".venv\Scripts\python.exe"
$logs = Join-Path $backend "data\logs"
New-Item -ItemType Directory -Path $logs -Force | Out-Null

if (-not (Test-Path -LiteralPath $venvPython)) {
    Write-Host "Creation de l'environnement Python..."
    python -m venv (Join-Path $backend ".venv")
}

if (-not $SkipInstall) {
    & $venvPython -m pip install -r (Join-Path $backend "requirements.txt")
    if (-not (Test-Path -LiteralPath (Join-Path $frontend "node_modules"))) {
        Push-Location $frontend
        try {
            npm install
        }
        finally {
            Pop-Location
        }
    }
}

if (-not (Test-Path -LiteralPath (Join-Path $backend ".env")) -and (Test-Path -LiteralPath (Join-Path $backend ".env.example"))) {
    Copy-Item -LiteralPath (Join-Path $backend ".env.example") -Destination (Join-Path $backend ".env")
}

$ffmpegTools = Join-Path $root ".tools\ffmpeg"
$localFfmpeg = Get-ChildItem -Path $ffmpegTools -Recurse -Filter "ffmpeg.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
$localFfprobe = Get-ChildItem -Path $ffmpegTools -Recurse -Filter "ffprobe.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
$systemFfmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
$systemFfprobe = Get-Command ffprobe -ErrorAction SilentlyContinue
if ((-not $localFfmpeg -or -not $localFfprobe) -and (-not $systemFfmpeg -or -not $systemFfprobe)) {
    Write-Host "Telechargement de FFmpeg portable..."
    New-Item -ItemType Directory -Path $ffmpegTools -Force | Out-Null
    $ffmpegArchive = Join-Path $ffmpegTools "ffmpeg-release-essentials.zip"
    Invoke-WebRequest -Uri "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" -OutFile $ffmpegArchive
    Expand-Archive -LiteralPath $ffmpegArchive -DestinationPath $ffmpegTools -Force
    Remove-Item -LiteralPath $ffmpegArchive -Force
    $localFfmpeg = Get-ChildItem -Path $ffmpegTools -Recurse -Filter "ffmpeg.exe" -File | Select-Object -First 1
    $localFfprobe = Get-ChildItem -Path $ffmpegTools -Recurse -Filter "ffprobe.exe" -File | Select-Object -First 1
}
if ($localFfmpeg -and $localFfprobe) {
    $env:PATH = "$($localFfmpeg.DirectoryName);$env:PATH"
    $env:FFMPEG_PATH = $localFfmpeg.FullName
    $env:FFPROBE_PATH = $localFfprobe.FullName
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue) -or -not (Get-Command ffprobe -ErrorAction SilentlyContinue)) {
    throw "FFmpeg et FFprobe sont requis mais n'ont pas pu être installés ou détectés."
}

$backendProcess = Start-Process `
    -FilePath $venvPython `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
    -WorkingDirectory $backend `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "backend.stdout.log") `
    -RedirectStandardError (Join-Path $logs "backend.stderr.log") `
    -PassThru

$frontendProcess = Start-Process `
    -FilePath "npm.cmd" `
    -ArgumentList "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173" `
    -WorkingDirectory $frontend `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "frontend.stdout.log") `
    -RedirectStandardError (Join-Path $logs "frontend.stderr.log") `
    -PassThru

Write-Host ""
Write-Host "Auto Short demarre."
Write-Host "Frontend : http://127.0.0.1:5173"
Write-Host "Backend  : http://127.0.0.1:8000"
Write-Host "Logs     : $logs"
Write-Host "PID backend=$($backendProcess.Id) frontend=$($frontendProcess.Id)"
