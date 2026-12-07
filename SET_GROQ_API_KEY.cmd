@echo off
setlocal
cd /d "%~dp0"
set "POLICYGUARD_KEY_FILE=%~f0"
set "POLICYGUARD_KEY_ARG=%~1"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$body=[IO.File]::ReadAllText($env:POLICYGUARD_KEY_FILE); $parts=[regex]::Split($body,'(?m)^# POWERSHELL-BEGIN\r?$'); if($parts.Length -ne 2){throw 'Script is incomplete'}; & ([scriptblock]::Create($parts[1]))"
set "POLICYGUARD_KEY_RESULT=%errorlevel%"
if "%~1"=="" pause
exit /b %POLICYGUARD_KEY_RESULT%
# POWERSHELL-BEGIN
$ErrorActionPreference = 'Stop'

Write-Host 'PolicyGuard - Configure Groq API Key'
Write-Host 'Saves your key locally to .local\groq.env (ignored by Git).'
Write-Host ''

$k = [string]$env:POLICYGUARD_KEY_ARG
if ([string]::IsNullOrWhiteSpace($k)) {
    $k = Read-Host 'Paste your Groq API key (gsk_...)'
}
$k = $k.Trim().Trim('"', "'")
if ([string]::IsNullOrWhiteSpace($k)) {
    Write-Host 'ERROR: API key cannot be empty.' -ForegroundColor Red
    exit 1
}

$dir = Join-Path (Get-Location) '.local'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Set-Content -LiteralPath (Join-Path $dir 'groq.env') -Value ('GROQ_API_KEY=' + $k) -Encoding UTF8
Write-Host 'Saved Groq API key to .local\groq.env.' -ForegroundColor Green
Write-Host 'Restart PolicyGuard if it is already running so the new key takes effect.'
