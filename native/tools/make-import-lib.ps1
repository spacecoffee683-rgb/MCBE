# Generate LeviLamina.lib from the shipped LeviLamina.dll (no official SDK import lib needed).
# ASCII-only so it runs on any PowerShell.
param(
    [Parameter(Mandatory = $true)][string]$Dll,
    [string]$OutDir = (Join-Path (Split-Path $PSScriptRoot -Parent) 'build')
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$dump = Join-Path $OutDir 'exports.txt'
$def = Join-Path $OutDir 'LeviLamina.def'
$lib = Join-Path $OutDir 'LeviLamina.lib'
$vs = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat'
if (-not (Test-Path -LiteralPath $vs)) { throw "VsDevCmd.bat not found: $vs" }
if (-not (Test-Path -LiteralPath $Dll)) { throw "LeviLamina.dll not found: $Dll" }

$cmd = 'call "' + $vs + '" -arch=x64 -host_arch=x64 >nul && dumpbin /nologo /exports "' + $Dll + '" > "' + $dump + '"'
cmd /c $cmd | Out-Null

$names = New-Object System.Collections.Generic.List[string]
foreach ($line in Get-Content -LiteralPath $dump) {
    if ($line -match '^\s+\d+\s+[0-9A-Fa-f]+\s+[0-9A-Fa-f]+\s+(\S+)') {
        $name = $Matches[1]
        if ($name -ne 'name') { $names.Add($name) }
    }
}
$names = $names | Sort-Object -Unique
if ($names.Count -eq 0) { throw "no exports parsed from $Dll" }

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add('LIBRARY LeviLamina')
$lines.Add('EXPORTS')
foreach ($n in $names) { $lines.Add('    ' + $n) }
Set-Content -LiteralPath $def -Value $lines -Encoding ascii

$cmd = 'call "' + $vs + '" -arch=x64 -host_arch=x64 >nul && lib /nologo /def:"' + $def + '" /machine:x64 /out:"' + $lib + '"'
cmd /c $cmd | Out-Null
if ($LASTEXITCODE -ne 0) { throw "lib.exe failed ($LASTEXITCODE)" }
Write-Host ("import lib: {0} ({1:N0} symbols, {2:N0} KB)" -f $lib, $names.Count, ((Get-Item $lib).Length / 1KB))
