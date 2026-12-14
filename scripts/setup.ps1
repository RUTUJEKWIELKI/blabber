# incommon - przygotowanie srodowiska na Windows (PowerShell, RC1).
# Domyslnie lokalny dev (jak pnpm setup:local). Bez nadpisywania plikow.
#
#   .\scripts\setup.ps1              # lokalny dev
#   .\scripts\setup.ps1 -Install     # + pnpm install
#   .\scripts\setup.ps1 -Production  # utworz .env.production z przykladu
#
# Jesli PowerShell blokuje skrypty: Set-ExecutionPolicy -Scope Process Bypass
param(
    [switch]$Install,
    [switch]$Production
)

$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

function Test-Cmd($name) {
    return $null -ne (Get-Command $name -ErrorAction SilentlyContinue)
}

Write-Host "== Kontrola narzedzi =="
if (Test-Cmd node) { Write-Host "node: $(node --version)" }
else { Write-Host "BLAD: brak Node >= 20 w PATH - zainstaluj z nodejs.org (LTS)" }
if (Test-Cmd pnpm) { Write-Host "pnpm: $(pnpm --version)" }
elseif (Test-Cmd corepack) { Write-Host "pnpm: przez corepack (corepack enable; corepack prepare pnpm@12.26.0 --activate)" }
else { Write-Host "UWAGA: brak pnpm - npm install -g pnpm@12.26.0" }
if (Test-Cmd docker) { Write-Host "docker: $(docker --version)" }
else { Write-Host "UWAGA: brak Docker Desktop - infra z compose nie wstanie; patrz docs/START-HERE.md" }
if (Test-Cmd git) { Write-Host "git: $(git --version)" }

if ($Production) {
    if (Test-Path ".env.production") {
        Write-Host ".env.production istnieje (nie nadpisuje)"
    } else {
        Copy-Item ".env.production.example" ".env.production"
        Write-Host "Utworzono .env.production - uzupelnij ZMIEN_MNIE i domeny, potem:"
        Write-Host "  node scripts/env-check.mjs --production"
    }
    foreach ($appEnv in @("apps/server/.env", "apps/web/.env")) {
        if (-not (Test-Path $appEnv)) {
            Copy-Item ".env.production" $appEnv
            Write-Host "Skopiowano .env.production -> $appEnv"
        }
    }
    Write-Host "Deploy produkcyjny rob z VPS (Linux): ./scripts/deploy.sh - patrz docs/START-HERE.md"
    exit 0
}

# Lokalny dev: deleguj do cross-platform skryptu Node.
if (-not (Test-Cmd node)) { exit 1 }
if ($Install) {
    node scripts/setup-local.mjs --install
} else {
    node scripts/setup-local.mjs
}
exit $LASTEXITCODE
