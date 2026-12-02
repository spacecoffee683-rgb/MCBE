#pragma once

#include "core/Types.h"

#include <optional>

namespace bpp {

// 结构局部坐标 <-> 相对原点的世界偏移（先镜像，再顺时针旋转）。
[[nodiscard]] std::array<int, 3> worldSize(std::array<int, 3> const& size, int rotationDeg);

[[nodiscard]] std::array<int, 3> localToWorldOffset(
    std::array<int, 3> const& size,
    int                       rotationDeg,
    Mirror                    mirror,
    int                       lx,
    int                       ly,
    int                       lz
);

[[nodiscard]] std::optional<std::array<int, 3>> worldToLocal(
    std::array<int, 3> const& origin,
    std::array<int, 3> const& size,
    int                       rotationDeg,
    Mirror                    mirror,
    int                       wx,
    int                       wy,
    int                       wz
);

[[nodiscard]] int normalizeRotation(int rotationDeg);
[[nodiscard]] Mirror normalizeMirror(std::string const& mirror);

[[nodiscard]] bool layerShown(LayerView const& layer, int lx, int ly, int lz);

} // namespace bpp
