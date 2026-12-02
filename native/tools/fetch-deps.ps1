# 下载 LeviLamina 头文件所依赖的第三方库（只取头文件），供手动编译使用。
$ErrorActionPreference = 'Stop'
$root = 'D:\workplace\blueprint-native\third_party\deps'
New-Item -ItemType Directory -Force -Path $root | Out-Null

$deps = @(
    @{ name = 'concurrentqueue'; url = 'https://codeload.github.com/cameron314/concurrentqueue/tar.gz/refs/tags/v1.0.4' },
    @{ name = 'fmt';             url = 'https://codeload.github.com/fmtlib/fmt/tar.gz/refs/tags/11.2.0' },
    @{ name = 'expected-lite';   url = 'https://codeload.github.com/martinmoene/expected-lite/tar.gz/refs/tags/v0.8.0' },
    @{ name = 'entt';            url = 'https://codeload.github.com/skypjack/entt/tar.gz/refs/tags/v4.0.0' },
    @{ name = 'parallel-hashmap';url = 'https://codeload.github.com/greg7mdp/parallel-hashmap/tar.gz/refs/tags/v2.0.0' },
    @{ name = 'gsl';             url = 'https://codeload.github.com/microsoft/GSL/tar.gz/refs/tags/v4.2.0' },
    @{ name = 'pfr';             url = 'https://codeload.github.com/boostorg/pfr/tar.gz/refs/tags/2.1.1' },
    @{ name = 'magic_enum';      url = 'https://codeload.github.com/Neargye/magic_enum/tar.gz/refs/tags/v0.9.7' },
    @{ name = 'ctre';            url = 'https://codeload.github.com/hanickadot/compile-time-regular-expressions/tar.gz/refs/tags/3.8.1' },
    @{ name = 'type_safe';       url = 'https://codeload.github.com/foonathan/type_safe/tar.gz/refs/tags/v0.2.4' },
    @{ name = 'nlohmann';        url = 'https://codeload.github.com/nlohmann/json/tar.gz/refs/tags/v3.12.0' },
    @{ name = 'libhat';          url = 'https://codeload.github.com/BisUmTo/libhat/tar.gz/refs/tags/v0.4.0' },
    @{ name = 'glm';             url = 'https://codeload.github.com/g-truc/glm/tar.gz/refs/tags/1.0.1' }
)

foreach ($dep in $deps) {
    $dir = Join-Path $root $dep.name
    if (Test-Path -LiteralPath $dir) {
        Write-Host "skip $($dep.name)"
        continue
    }
    $tar = Join-Path $root ($dep.name + '.tar.gz')
    try {
        Invoke-WebRequest -Uri $dep.url -OutFile $tar -UseBasicParsing -TimeoutSec 180
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        tar -xzf $tar -C $dir --strip-components=1
        Remove-Item -LiteralPath $tar -Force
        Write-Host "ok   $($dep.name)"
    } catch {
        Write-Host "FAIL $($dep.name): $($_.Exception.Message)"
    }
}
