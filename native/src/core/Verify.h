#pragma once

#include "core/Types.h"

#include <set>
#include <string>

namespace bpp {

using IgnoreSet = std::set<std::string>;

[[nodiscard]] IgnoreSet buildIgnoreSet(bool ignoreSignal, bool ignoreGrowth, bool liquids, IgnoreSet extra = {});

// 返回不一致的状态名。
[[nodiscard]] std::vector<std::string>
diffStates(StateMap const& expected, StateMap const& actual, IgnoreSet const& ignore);

[[nodiscard]] Classification classify(
    std::optional<PaletteEntry> const& expected,
    std::string const&                 actualId,
    StateMap const&                    actualStates,
    IgnoreSet const&                   ignore
);

[[nodiscard]] double matchRatio(Stats const& stats);
[[nodiscard]] bool   isSuspicious(Stats const& stats, int minScanned = 400);

} // namespace bpp
