#pragma once

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bpp::json {

struct Value {
    enum class Type { Null, Bool, Number, String, Array, Object };

    Type        type{Type::Null};
    bool        boolean{false};
    double      number{0.0};
    std::string string;

    std::vector<Value>                        array;
    std::vector<std::pair<std::string, Value>> object;

    [[nodiscard]] Value const* find(std::string_view key) const;
    [[nodiscard]] Value const* at(size_t index) const;
    [[nodiscard]] size_t       count() const;

    [[nodiscard]] double      asNumber(double fallback = 0.0) const;
    [[nodiscard]] int         asInt(int fallback = 0) const;
    [[nodiscard]] bool        asBool(bool fallback = false) const;
    [[nodiscard]] std::string asString(std::string fallback = {}) const;
};

[[nodiscard]] std::optional<Value> parse(std::string_view text);

} // namespace bpp::json
