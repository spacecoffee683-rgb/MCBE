#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace bpp {

enum class Axis : uint8_t { X, Y, Z };
enum class LayerMode : uint8_t { All, Only, UpTo };
enum class Mirror : uint8_t { None, X, Z };
enum class BlockKind : uint8_t { Correct, Missing, WrongBlock, WrongState, Extra, Hidden, Skipped };

struct StateValue {
    enum class Kind : uint8_t { Int, Bool, String } kind{Kind::Int};
    long long   number{0};
    bool        boolean{false};
    std::string text;

    static StateValue makeInt(long long v) { StateValue s; s.kind = Kind::Int; s.number = v; return s; }
    static StateValue makeBool(bool v) { StateValue s; s.kind = Kind::Bool; s.boolean = v; return s; }
    static StateValue makeString(std::string v) { StateValue s; s.kind = Kind::String; s.text = std::move(v); return s; }

    [[nodiscard]] std::string key() const;
};

using StateMap = std::vector<std::pair<std::string, StateValue>>;

struct PaletteEntry {
    std::string id;
    StateMap    states;
};

struct Schematic {
    std::array<int, 3>            size{1, 1, 1};
    std::vector<PaletteEntry>     palette;
    std::vector<std::vector<int32_t>> layers;
};

struct LayerView {
    Axis      axis{Axis::Y};
    int       cut{0};
    bool      keepHigh{false};
    LayerMode mode{LayerMode::All};
};

struct Placement {
    std::array<int, 3> origin{0, 0, 0};
    int                rotationDeg{0};
    Mirror             mirror{Mirror::None};
    LayerView          layer{};
    bool               liquids{true};
};

struct Classification {
    BlockKind                 kind{BlockKind::Hidden};
    std::vector<std::string>  differingStates;
};

struct Stats {
    int correct{0};
    int missing{0};
    int wrongBlock{0};
    int wrongState{0};
    int extra{0};
    int hidden{0};
    int skipped{0};
    int scanned{0};
};

[[nodiscard]] inline bool isAirId(std::string const& id) {
    return id.empty() || id == "minecraft:air" || id == "minecraft:void_air" || id == "minecraft:cave_air";
}

} // namespace bpp
