# Build BlueprintPlusNative.dll with MSVC (no xmake, no official SDK package).
# ASCII-only so it runs on any PowerShell.
param(
    [string]$Root = (Split-Path $PSScriptRoot -Parent),
    [string]$Config = 'Release'
)

$ErrorActionPreference = 'Stop'
Push-Location $Root
try {
    $vs = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat'
    if (-not (Test-Path -LiteralPath $vs)) { throw "VsDevCmd.bat not found: $vs" }
    if (-not (Test-Path -LiteralPath 'build\LeviLamina.lib')) { throw 'build\LeviLamina.lib missing; run make-import-lib.ps1 first' }

    $deps = 'third_party\deps'
    $incs = @(
        '-I src',
        '-I third_party\LeviLamina\src',
        '-I third_party\LeviLamina\src-client',
        "-I $deps\concurrentqueue",
        "-I $deps\fmt\include",
        "-I $deps\expected-lite-master\include",
        "-I $deps\entt\src",
        "-I $deps\parallel-hashmap",
        "-I $deps\gsl\include",
        "-I $deps\magic_enum\include",
        "-I $deps\type_safe\include",
        "-I $deps\nlohmann\include",
        "-I $deps\glm",
        "-I $deps\leveldb\include",
        "-I $deps\ctre\include",
        "-I $deps\rapidjson\include",
        "-I $deps\stb",
        "-I $deps\pfr\include",
        "-I $deps\libhat\include"
    ) -join ' '

    $sources = @(
        'src\mod\Plugin.cpp',
        'src\mod\MemoryOperators.cpp',
        'src\io\Json.cpp',
        'src\io\LamiumPlacements.cpp',
        'src\core\Types.cpp',
        'src\core\Geometry.cpp',
        'src\core\States.cpp',
        'src\core\Verify.cpp',
        'src\core\Schematic.cpp',
        'src\core\StructureExport.cpp',
        'src\core\StructureNbt.cpp'
    ) -join ' '

    $opt = if ($Config -eq 'Debug') { '/Od /Zi' } else { '/O2' }
    $cmd = 'call "' + $vs + '" -arch=x64 -host_arch=x64 >nul && cl /nologo /std:c++20 /EHsc /utf-8 /MD ' + $opt +
           ' /W3 /wd4996 /DNOMINMAX /DBPP_EMPTY_MCAPI /DUNICODE /D_HAS_CXX23=1 /DFMT_HEADER_ONLY ' + $incs +
           ' /LD ' + $sources + ' /Fe:build\BlueprintPlusNative.dll /link /LIBPATH:build LeviLamina.lib user32.lib'
    cmd /c $cmd
    if ($LASTEXITCODE -ne 0) { throw "compile failed ($LASTEXITCODE)" }
    Write-Host ("built: build\BlueprintPlusNative.dll ({0:N0} KB)" -f ((Get-Item 'build\BlueprintPlusNative.dll').Length / 1KB))
} finally {
    Pop-Location
}
