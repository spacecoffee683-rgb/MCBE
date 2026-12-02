#pragma once

#include <filesystem>
#include <optional>
#include <string>
#include <vector>

namespace bpp::io {

// Lamium 的 <world>/lamium/schematics.json 里的一个放置。
struct PlacementRecord {
    std::string file;
    std::string name;
    int         x{0};
    int         y{0};
    int         z{0};
    int         rotation{0}; // 0..3（90° 的倍数）
    int         mirror{0};   // 0 无 / 1 东西 / 2 南北
    int         dimension{0};
    bool        visible{true};
};

struct PlacementFile {
    std::vector<PlacementRecord> placements;
    int                          selected{0};
};

[[nodiscard]] std::optional<PlacementFile> readPlacementsFile(std::filesystem::path const& file);

// 把 Lamium 的 rotation(0..3)/mirror(0..2) 换成我们的表示。
[[nodiscard]] int    rotationDegrees(int rotation);
[[nodiscard]] char const* mirrorName(int mirror);

} // namespace bpp::io
