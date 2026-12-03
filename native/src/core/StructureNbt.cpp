#include "core/StructureNbt.h"

#include "io/NbtWriter.h"

namespace bpp::core {

std::string buildInnerNbt(
    std::vector<std::string> const& palette,
    std::vector<int32_t> const&     indices,
    std::array<int, 3> const&       size
) {
    (void)size; // 尺寸由外层 header 提供，内部只按索引顺序写

    io::NbtWriter w;
    w.root();

    // block_indices: [layer0, layer1]
    w.beginList("block_indices", io::NbtWriter::TagList, 2);
    w.listListStart(io::NbtWriter::TagInt, static_cast<int32_t>(indices.size()));
    for (int32_t value : indices) w.listIntValue(value);
    w.listListStart(io::NbtWriter::TagInt, static_cast<int32_t>(indices.size()));
    for (size_t i = 0; i < indices.size(); ++i) w.listIntValue(-1);

    // entities
    w.beginList("entities", io::NbtWriter::TagCompound, 0);

    // palette.default.block_palette / block_position_data
    w.beginCompound("palette");
    w.beginCompound("default");
    w.beginList("block_palette", io::NbtWriter::TagCompound, static_cast<int32_t>(palette.size()));
    for (auto const& name : palette) {
        w.listCompoundStart();
        w.tagString("name", name);
        w.beginCompound("states");
        w.endCompound();
        w.tagInt("version", 18168865);
        w.endCompound();
    }
    w.beginCompound("block_position_data");
    w.endCompound();
    w.endCompound(); // default
    w.endCompound(); // palette

    w.endCompound(); // root
    return w.buffer;
}

} // namespace bpp::core
