#include "core/Verify.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>

namespace bpp {
namespace {

std::string lower(std::string const& s) {
    std::string out = s;
    std::transform(out.begin(), out.end(), out.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return out;
}

std::string_view stripNamespace(std::string_view name) {
    constexpr std::string_view prefix = "minecraft:";
    if (name.size() > prefix.size() && name.substr(0, prefix.size()) == prefix) return name.substr(prefix.size());
    return name;
}

std::optional<double> asNumber(StateValue const& v) {
    switch (v.kind) {
    case StateValue::Kind::Int:
        return static_cast<double>(v.number);
    case StateValue::Kind::Bool:
        return v.boolean ? 1.0 : 0.0;
    case StateValue::Kind::String: {
        if (v.text.empty()) return std::nullopt;
        if (v.text == "true") return 1.0;
        if (v.text == "false") return 0.0;
        char* end = nullptr;
        double parsed = std::strtod(v.text.c_str(), &end);
        if (end != v.text.c_str() && *end == '\0') return parsed;
        return std::nullopt;
    }
    }
    return std::nullopt;
}

bool valuesEqual(StateValue const& a, StateValue const& b) {
    auto na = asNumber(a);
    auto nb = asNumber(b);
    if (na && nb) return *na == *nb;
    return lower(a.text) == lower(b.text);
}

bool isSkipId(std::string const& id) {
    static const std::set<std::string> kSkip{
        "minecraft:structure_block", "minecraft:structure_void", "minecraft:jigsaw",
        "minecraft:light_block",     "minecraft:barrier",
    };
    return kSkip.count(id) > 0;
}

StateValue const* lookup(StateMap const& states, std::string const& name) {
    for (auto const& [key, value] : states) {
        if (key == name) return &value;
    }
    auto target = stripNamespace(name);
    for (auto const& [key, value] : states) {
        if (stripNamespace(key) == target) return &value;
    }
    return nullptr;
}

} // namespace

IgnoreSet buildIgnoreSet(bool ignoreSignal, bool ignoreGrowth, bool liquids, IgnoreSet extra) {
    IgnoreSet set{"update_bit", "persistent_bit"};
    if (ignoreSignal) {
        for (auto const& name : {"redstone_signal", "powered", "powered_bit", "button_pressed_bit", "toggle_bit", "open_bit"}) {
            set.insert(name);
        }
    }
    if (ignoreGrowth) {
        for (auto const& name : {"age", "growth", "moisturized_amount", "segment_amount", "height", "hanging"}) {
            set.insert(name);
        }
    }
    if (!liquids) set.insert("liquid_depth");
    for (auto const& name : extra) set.insert(name);
    return set;
}

std::vector<std::string> diffStates(StateMap const& expected, StateMap const& actual, IgnoreSet const& ignore) {
    std::vector<std::string> diffs;
    for (auto const& [name, expValue] : expected) {
        if (ignore.count(std::string(stripNamespace(name)))) continue;
        auto const* actValue = lookup(actual, name);
        if (!actValue) {
            diffs.push_back(name);
            continue;
        }
        if (!valuesEqual(expValue, *actValue)) diffs.push_back(name);
    }
    return diffs;
}

Classification classify(
    std::optional<PaletteEntry> const& expected,
    std::string const&                 actualId,
    StateMap const&                    actualStates,
    IgnoreSet const&                   ignore
) {
    Classification out;
    if (!expected) {
        out.kind = BlockKind::Hidden;
        return out;
    }
    if (isSkipId(expected->id)) {
        out.kind = BlockKind::Skipped;
        return out;
    }

    bool const actualAir   = isAirId(actualId);
    bool const expectedAir = isAirId(expected->id);

    if (expectedAir && actualAir) {
        out.kind = BlockKind::Correct;
        return out;
    }
    if (expectedAir && !actualAir) {
        out.kind = BlockKind::Extra;
        return out;
    }
    if (!expectedAir && actualAir) {
        out.kind = BlockKind::Missing;
        return out;
    }
    if (expected->id != actualId) {
        out.kind = BlockKind::WrongBlock;
        return out;
    }

    out.differingStates = diffStates(expected->states, actualStates, ignore);
    out.kind            = out.differingStates.empty() ? BlockKind::Correct : BlockKind::WrongState;
    return out;
}

double matchRatio(Stats const& stats) {
    if (stats.scanned <= 0) return 1.0;
    return static_cast<double>(stats.correct) / static_cast<double>(stats.scanned);
}

bool isSuspicious(Stats const& stats, int minScanned) {
    if (stats.scanned < minScanned) return false;
    return matchRatio(stats) < 0.3;
}

} // namespace bpp
