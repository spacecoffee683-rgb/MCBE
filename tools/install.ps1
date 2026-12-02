# Install Blueprint+ into a world: copy the behavior pack and register it in
# world_behavior_packs.json (with backups). ASCII-only so it runs on any PowerShell.
#
# Usage:
#   .\install.ps1 -World "C:\...\minecraftWorlds\<world-folder>"
param(
  [Parameter(Mandatory = $true)][string]$World,
  [string]$PackSource = (Join-Path $PSScriptRoot '..\pack'),
  [string]$PackId = 'ebe4e21a-53e9-4ffc-82de-830027c1cd79'
)

$ErrorActionPreference = 'Stop'
$World = (Resolve-Path -LiteralPath $World).Path
$PackSource = (Resolve-Path -LiteralPath $PackSource).Path

$manifestPath = Join-Path $PackSource 'manifest.json'
$manifest = [System.IO.File]::ReadAllText($manifestPath) | ConvertFrom-Json
if ($manifest.header.uuid -ne $PackId) {
  throw "manifest UUID ($($manifest.header.uuid)) does not match -PackId ($PackId)"
}
if (-not (Test-Path -LiteralPath (Join-Path $PackSource 'scripts\main.js'))) {
  throw "scripts\main.js not found under $PackSource"
}
$packVersion = @($manifest.header.version)

$bpRoot = Join-Path $World 'behavior_packs'
$dest = Join-Path $bpRoot 'BlueprintPlus'
New-Item -ItemType Directory -Force -Path $bpRoot | Out-Null

if (Test-Path -LiteralPath $dest) {
  $backup = "$dest.bak-$(Get-Date -Format yyyyMMdd-HHmmss)"
  Move-Item -LiteralPath $dest -Destination $backup
  Write-Host "previous version moved to $backup"
}
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item -Path (Join-Path $PackSource '*') -Destination $dest -Recurse -Force
Write-Host "pack copied to $dest"

$jsonPath = Join-Path $World 'world_behavior_packs.json'
if (Test-Path -LiteralPath $jsonPath) {
  Copy-Item -LiteralPath $jsonPath -Destination "$jsonPath.bak-bpp" -Force
  $raw = [System.IO.File]::ReadAllText($jsonPath)
  if ([string]::IsNullOrWhiteSpace($raw)) { $raw = '[]' }
  $list = @($raw | ConvertFrom-Json)
} else {
  $list = @()
}

$hasEntry = @($list | Where-Object { $_.pack_id -eq $PackId }).Count -gt 0
$newList = @()
foreach ($item in $list) {
  if ($item.pack_id -eq $PackId) {
    $newList += [pscustomobject]@{ pack_id = $PackId; version = $packVersion }
  } else {
    $newList += $item
  }
}
if (-not $hasEntry) {
  $newList += [pscustomobject]@{ pack_id = $PackId; version = $packVersion }
}
$list = $newList

$json = ConvertTo-Json -InputObject @($list) -Depth 6
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($jsonPath, $json, $utf8)
Write-Host "registered in $jsonPath (backup: $jsonPath.bak-bpp)"
Write-Host ''
Write-Host 'Done. If it does not load in game:'
Write-Host '  1) World settings -> Behavior packs: make sure "Blueprint+" is enabled'
Write-Host '  2) Settings -> Creator -> Content log: look for [Blueprint+] lines or errors'
