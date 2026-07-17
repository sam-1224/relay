# Relay — one-command local dev boot (Windows).
# Starts the agent service (:8000) and web app (:3000) in separate windows so
# they survive independently of any parent process. Run from the repo root:
#   ./start-dev.ps1
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

Write-Host "Starting Relay agent service on :8000 ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList @(
  "-NoExit", "-Command",
  "Set-Location '$root\apps\agent'; uv run python run.py"
)

Write-Host "Starting Relay web app on :3000 ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList @(
  "-NoExit", "-Command",
  "Set-Location '$root'; pnpm --filter web dev"
)

Write-Host ""
Write-Host "Both servers launching in their own windows." -ForegroundColor Green
Write-Host "  Web:   http://localhost:3000"
Write-Host "  Agent: http://localhost:8000  (health: /healthz, status: /v1/status)"
Write-Host "Close those windows to stop the servers."
