#include "core/States.h"

#include "core/Geometry.h"

#include <array>
#include <optional>
#include <string_view>

namespace bpp {
namespace {

struct Vec2 {
    int x{0};
    int z{0};
};

Vec2 rotateVec(Vec2 v, int steps) {
    for (int i = 0; i < steps; ++i) v = Vec2{-v.z, v.x};
    return v;
}

Vec2 mirrorVec(Vec2 v, Mirror mirror) {
    if (mirror == Mirror::X) v.x = -v.x;
    if (mirror == Mirror::Z) v.z = -v.z;
    return v;
}

std::optional<Vec2> cardToVec(std::string_view name) {
    if (name == "north") return Vec2{0, -1};
    if (name == "south") return Vec2{0, 1};
    if (name == "east") return Vec2{1, 0};
    if (name == "west") return Vec2{-1, 0};
    return std::nullopt;
}

std::string_view vecToCard(Vec2 v) {
    if (v.x == 0 && v.z == -1) return "north";
    if (v.x == 0 && v.z == 1) return "south";
    if (v.x == 1 && v.z == 0) return "east";
    if (v.x == -1 && v.z == 0) return "west";
    return {};
}

std::string_view stripNamespace(std::string_view name) {
    constexpr std::string_view prefix = "minecraft:";
    if (name.size() > prefix.size() && name.substr(0, prefix.size()) == prefix) {
        return name.substr(prefix.size());
    }
    return name;
}

bool isInvariant(std::string_view base) {
    static constexpr std::array<std::string_view, 18> kNames{
        "upside_down_bit", "open_bit",      "powered_bit", "lit",          "toggle_bit",
        "button_pressed_bit", "in_wall_bit", "disarmed_bit", "hanging",     "attachment",
        "age",             "growth",       "moisturized_amount", "liquid_depth", "update_bit",
        "persistent_bit",  "stripped_bit", "explode_bit",
    };
    for (auto n : kNames) {
        if (base == n) return true;
    }
    return false;
}

bool looksDirectional(std::string_view base) {
    static constexpr std::array<std::string_view, 9> kHints{
        "direction", "facing", "axis", "corner", "connection", "rail", "rotation", "diagonal", "hanging",
    };
    for (auto h : kHints) {
        if (base.find(h) != std::string_view::npos) return true;
    }
    return false;
}

std::string moveCard(std::string_view card, int steps, Mirror mirror) {
    auto v = cardToVec(card);
    if (!v) return std::string(card);
    auto moved = rotateVec(mirrorVec(*v, mirror), steps);
    auto name  = vecToCard(moved);
    return name.empty() ? std::string(card) : std::string(name);
}

std::string moveCorner(std::string const& value, int steps, Mirror mirror) {
    auto            pos = value.find('_');
    if (pos == std::string::npos) return value;
    std::string a = moveCard(std::string_view(value).substr(0, pos), steps, mirror);
    std::string b = moveCard(std::string_view(value).substr(pos + 1), steps, mirror);
    auto        ns = [](std::string const& s) { return s == "north" || s == "south"; };
    if ((b == "north" || b == "south") && (a == "east" || a == "west")) std::swap(a, b);
    if (ns(a) && (b == "east" || b == "west")) return a + "_" + b;
    return a + "_" + b;
}

int asInt(StateValue const& v, int fallback) {
    if (v.kind == StateValue::Kind::Int) return static_cast<int>(v.number);
    if (v.kind == StateValue::Kind::Bool) return v.boolean ? 1 : 0;
    if (v.text.empty()) return fallback;
    char* end = nullptr;
    long  parsed = std::strtol(v.text.c_str(), &end, 10);
    if (end == v.text.c_str() || *end != '\0') return fallback;
    return static_cast<int>(parsed);
}

StateValue makeIntValue(StateValue const& like, int value) {
    if (like.kind == StateValue::Kind::String) return StateValue::makeString(std::to_string(value));
    return StateValue::makeInt(value);
}

} // namespace

TransformedStates transformStates(StateMap const& states, int rotationDeg, Mirror mirror) {
    TransformedStates out;
    int const         steps = normalizeRotation(rotationDeg) / 90;
    if (steps == 0 && mirror == Mirror::None) {
        out.states = states;
        return out;
    }

    for (auto const& [name, value] : states) {
        std::string_view base = stripNamespace(name);

        if (base.rfind("wall_connection_type_", 0) == 0) {
            std::string dir(base.substr(std::string_view("wall_connection_type_").size()));
            out.states.emplace_back("wall_connection_type_" + moveCard(dir, steps, mirror), value);
            continue;
        }

        if (base == "facing_direction") {
            int const n = asInt(value, 0);
            if (n <= 1) {
                out.states.emplace_back(name, value);
            } else {
                static constexpr std::array<std::string_view, 6> kDirs{"", "", "north", "south", "west", "east"};
                auto moved = moveCard(kDirs[static_cast<size_t>(n)], steps, mirror);
                int  outN  = 2;
                if (moved == "south") outN = 3;
                if (moved == "west") outN = 4;
                if (moved == "east") outN = 5;
                out.states.emplace_back(name, makeIntValue(value, outN));
            }
            continue;
        }

        if (base == "cardinal_direction") {
            std::string moved = moveCard(value.text, steps, mirror);
            out.states.emplace_back(name, StateValue::makeString(moved));
            continue;
        }

        if (base == "weirdo_direction") {
            static constexpr std::array<std::string_view, 4> kDirs{"east", "west", "south", "north"};
            int const n = asInt(value, 0) & 3;
            auto moved = moveCard(kDirs[static_cast<size_t>(n)], steps, mirror);
            int  outN  = moved == "west" ? 1 : moved == "south" ? 2 : moved == "north" ? 3 : 0;
            out.states.emplace_back(name, makeIntValue(value, outN));
            continue;
        }

        if (base == "corner") {
            out.states.emplace_back(name, StateValue::makeString(moveCorner(value.text, steps, mirror)));
            continue;
        }

        if (base == "pillar_axis" || base == "portal_axis") {
            if (steps % 2 == 1 && (value.text == "x" || value.text == "z")) {
                out.states.emplace_back(name, StateValue::makeString(value.text == "x" ? "z" : "x"));
            } else {
                out.states.emplace_back(name, value);
            }
            continue;
        }

        if (base == "torch_facing_direction") {
            if (value.text == "top" || value.text == "bottom") {
                out.states.emplace_back(name, value);
            } else {
                out.states.emplace_back(name, StateValue::makeString(moveCard(value.text, steps, mirror)));
            }
            continue;
        }

        if (isInvariant(base)) {
            out.states.emplace_back(name, value);
            continue;
        }

        out.states.emplace_back(name, value);
        if (looksDirectional(base)) out.unknown.emplace_back(name);
    }
    return out;
}

std::vector<std::string> findUnknownStates(
    std::vector<PaletteEntry> const& palette,
    int                              rotationDeg,
    Mirror                           mirror
) {
    std::vector<std::string> found;
    if (normalizeRotation(rotationDeg) == 0 && mirror == Mirror::None) return found;

    for (auto const& entry : palette) {
        auto transformed = transformStates(entry.states, rotationDeg, mirror);
        for (auto const& name : transformed.unknown) {
            bool seen = false;
            for (auto const& existing : found) {
                if (existing == name) {
                    seen = true;
                    break;
                }
            }
            if (!seen) found.push_back(name);
        }
    }
    return found;
}

} // namespace bpp
