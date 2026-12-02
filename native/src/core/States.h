#pragma once

#include "core/Types.h"

#include <string>
#include <vector>

namespace bpp {

struct TransformedStates {
    StateMap                 states;
    std::vector<std::string> unknown;
};

// 按语义旋转/镜像方块状态；无法确定语义的方向状态会记入 unknown，值保持不变。
[[nodiscard]] TransformedStates transformStates(StateMap const& states, int rotationDeg, Mirror mirror);

// 检查整张调色板在旋转/镜像下是否会丢失方向语义。
[[nodiscard]] std::vector<std::string> findUnknownStates(
    std::vector<PaletteEntry> const& palette,
    int                              rotationDeg,
    Mirror                           mirror
);

} // namespace bpp
