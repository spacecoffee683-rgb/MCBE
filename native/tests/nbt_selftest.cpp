#include "core/StructureNbt.h"

#include <cstdint>
#include <fstream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> palette{"minecraft:stone", "minecraft:air"};
    std::vector<int32_t>     indices(8);
    for (int i = 0; i < 8; ++i) indices[i] = (i % 3 == 0) ? 0 : 1;

    auto nbt = bpp::core::buildInnerNbt(palette, indices, {2, 2, 2});
    std::ofstream out("tests/inner.nbt", std::ios::binary);
    out.write(nbt.data(), static_cast<std::streamsize>(nbt.size()));
    return 0;
}
