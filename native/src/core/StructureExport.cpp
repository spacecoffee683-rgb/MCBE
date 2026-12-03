#include "core/StructureExport.h"

#include "core/StructureNbt.h"
#include "io/NbtWriter.h"

#include "ll/api/utils/CompressUtils.h"

#include "mc/world/level/BlockPos.h"
#include "mc/world/level/BlockSource.h"
#include "mc/world/level/block/Block.h"

#include <algorithm>
#include <unordered_map>
#include <vector>

namespace bpp::core {
namespace {

constexpr int MaxSide = 128;

} // namespace

std::optional<std::string>
    buildStructureNbt(BlockSource& region, StructureBox const& box, std::string* error) {
    int const minX = std::min(box.minX, box.maxX);
    int const maxX = std::max(box.minX, box.maxX);
    int const minY = std::min(box.minY, box.maxY);
    int const maxY = std::max(box.minY, box.maxY);
    int const minZ = std::min(box.minZ, box.maxZ);
    int const maxZ = std::max(box.minZ, box.maxZ);

    int const sx = maxX - minX + 1;
    int const sy = maxY - minY + 1;
    int const sz = maxZ - minZ + 1;
    if (sx <= 0 || sy <= 0 || sz <= 0) {
        if (error) *error = "empty selection";
        return std::nullopt;
    }
    if (sx > MaxSide || sy > MaxSide || sz > MaxSide) {
        if (error) *error = "selection too large";
        return std::nullopt;
    }

    std::vector<std::string>             palette;
    std::unordered_map<std::string, int> lookup;
    std::vector<int32_t>                 indices;
    indices.reserve(static_cast<size_t>(sx) * sy * sz);

    for (int x = 0; x < sx; ++x) {
        for (int y = 0; y < sy; ++y) {
            for (int z = 0; z < sz; ++z) {
                BlockPos     pos{minX + x, minY + y, minZ + z};
                Block const& block = region.getBlock(pos);
                std::string  name  = block.isAir() ? std::string("minecraft:air") : block.getTypeName();

                auto it = lookup.find(name);
                int  idx;
                if (it == lookup.end()) {
                    idx = static_cast<int>(palette.size());
                    palette.push_back(name);
                    lookup.emplace(name, idx);
                } else {
                    idx = it->second;
                }
                indices.push_back(idx);
            }
        }
    }

    return buildInnerNbt(palette, indices, {sx, sy, sz});
}

std::optional<std::string> wrapStructureFile(
    std::string const&        innerNbt,
    std::array<int, 3> const& size,
    std::array<int, 3> const& origin
) {
    auto packed = ll::utils::compress_utils::compress(innerNbt, ll::utils::compress_utils::CompressFormat::Zlib);
    if (!packed.has_value()) return std::nullopt;

    io::NbtWriter w;
    w.root();
    w.tagByte("compression", 1);
    w.tagInt("format_version", 2);
    w.beginList("size", io::NbtWriter::TagInt, 3);
    for (int v : size) w.listIntValue(v);
    w.tagByteArray("structure", *packed);
    w.beginList("structure_world_origin", io::NbtWriter::TagInt, 3);
    for (int v : origin) w.listIntValue(v);
    w.endCompound();
    return w.buffer;
}

} // namespace bpp::core
