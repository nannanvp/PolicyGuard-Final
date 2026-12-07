@echo off
setlocal
cd /d "%~dp0"
set "POLICYGUARD_RESET_FILE=%~f0"
set "POLICYGUARD_RESET_ARG=%~1"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$body=[IO.File]::ReadAllText($env:POLICYGUARD_RESET_FILE); $parts=[regex]::Split($body,'(?m)^# POWERSHELL-BEGIN\r?$'); if($parts.Length -ne 2){throw 'Reset script is incomplete'}; & ([scriptblock]::Create($parts[1]))"
set "POLICYGUARD_RESET_RESULT=%errorlevel%"
if not "%POLICYGUARD_RESET_RESULT%"=="0" echo Reset did not finish. Read the message above.
if /i not "%~1"=="--yes" if /i not "%~1"=="-y" pause
exit /b %POLICYGUARD_RESET_RESULT%
# POWERSHELL-BEGIN
$ErrorActionPreference = 'Stop'

Write-Host 'PolicyGuard - Reset Data (Fresh Project with Only Admin Intact)'
Write-Host ''
Write-Host 'WARNING: This will remove all customers, agents, policies, chat history,'
Write-Host '         and local blockchain history in data\ (keeping .local\groq.env).'
Write-Host 'Stop PolicyGuard before running this script.'
Write-Host ''

if ($env:POLICYGUARD_RESET_ARG -notin @('--yes', '-y')) {
    $confirm = Read-Host 'Type YES to continue'
    if ($confirm -cne 'YES') {
        Write-Host 'Cancelled. Nothing was changed.'
        exit 0
    }
}

$node = $null
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
    & $nodeCmd.Source -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" 2>$null
    if ($LASTEXITCODE -eq 0) { $node = $nodeCmd.Source }
}
if (!$node) {
    $fallback = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
    if (Test-Path -LiteralPath $fallback) { $node = $fallback }
}
if (!$node) {
    Write-Host 'ERROR: Node.js 24 or newer is required.' -ForegroundColor Red
    exit 1
}

$dataDir = if ($env:POLICYGUARD_DATA) { [IO.Path]::GetFullPath($env:POLICYGUARD_DATA) } else { Join-Path (Get-Location) 'data' }
$adminPass = $null
$adminFile = Join-Path $dataDir 'INITIAL_ADMIN.txt'
if (Test-Path -LiteralPath $adminFile) {
    $txt = Get-Content -LiteralPath $adminFile -Raw
    if ($txt -match 'Password:\s*(.+)') { $adminPass = $matches[1].Trim() }
}

if (Test-Path -LiteralPath $dataDir) {
    try {
        Remove-Item -LiteralPath $dataDir -Recurse -Force
    } catch {
        Write-Host 'ERROR: Could not delete data\. Make sure PolicyGuard is stopped first.' -ForegroundColor Red
        exit 1
    }
}

Write-Host 'Reinitializing fresh chains and admin account...'
$env:POLICYGUARD_RESET_ADMIN_PASS = $adminPass
& $node -e "const path=require('node:path'); const {createApplication}=require('./lib/application'); (async()=>{ const dir=process.env.POLICYGUARD_DATA||path.join(process.cwd(),'data'); const app=await createApplication({directory:dir, autoStart:false, adminPassword:process.env.POLICYGUARD_RESET_ADMIN_PASS||undefined}); await app.close(); console.log('Fresh project ready. Only admin account exists.'); console.log('Admin credentials:', path.join(dir,'INITIAL_ADMIN.txt')); })().catch(e=>{console.error(e.message); process.exit(1);});"
if ($LASTEXITCODE -ne 0) {
    Write-Host 'ERROR: Failed to reinitialize fresh data directory.' -ForegroundColor Red
    exit 1
}

Write-Host ''
Write-Host 'Done! Start PolicyGuard with START_POLICYGUARD.cmd.' -ForegroundColor Green
