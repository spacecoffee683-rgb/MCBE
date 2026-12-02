#pragma once

#include "core/Types.h"

#include <optional>

namespace bpp {

// Bedrock .mcstructure 的方块索引顺序：x*(sy*sz) + y*sz + z
[[nodiscard]] int blockIndex(std::array<int, 3> const& size, int x, int y, int z);

[[nodiscard]] std::vector<int32_t> decodeRle(std::vector<int32_t> const& rle, size_t total);

// 取原始调色板条目（第 1 层是液体，必要时回退）。
[[nodiscard]] std::optional<PaletteEntry> rawEntryAt(
    Schematic const&  schematic,
    int               lx,
    int               ly,
    int               lz,
    bool              liquids
);

struct Expected {
    PaletteEntry       entry;
    std::array<int, 3> local{0, 0, 0};
    bool               hidden{false};
};

// palette 需要是已经过旋转/镜像变换的调色板（下标与 schematic.palette 对齐）。
[[nodiscard]] std::optional<Expected> expectedAt(
    Schematic const&                schematic,
    std::vector<PaletteEntry> const& palette,
    Placement const&                placement,
    int                             wx,
    int                             wy,
    int                             wz
);

} // namespace bpp
