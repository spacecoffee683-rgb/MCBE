#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace bpp::core {

// 由调色板 + 索引生成 .mcstructure 的内部 NBT（未压缩）。
// 纯逻辑，不依赖游戏，方便离线测试。
std::string buildInnerNbt(
    std::vector<std::string> const& palette,
    std::vector<int32_t> const&     indices,
    std::array<int, 3> const&       size
);

} // namespace bpp::core
