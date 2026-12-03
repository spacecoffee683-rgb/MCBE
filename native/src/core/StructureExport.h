#pragma once

#include <array>
#include <optional>
#include <string>

class BlockSource;

namespace bpp::core {

struct StructureBox {
    int minX, minY, minZ;
    int maxX, maxY, maxZ;
};

// 从客户端世界读取一个长方体区域，生成 .mcstructure 内部的 NBT（未压缩）。
std::optional<std::string> buildStructureNbt(BlockSource& region, StructureBox const& box, std::string* error);

// 把内部 NBT 包成完整 .mcstructure 文件内容（外层带 compression/format_version/size）。
std::optional<std::string>
    wrapStructureFile(std::string const& innerNbt, std::array<int, 3> const& size, std::array<int, 3> const& origin);

} // namespace bpp::core
