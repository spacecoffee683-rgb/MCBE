#include "core/Types.h"

#include <algorithm>
#include <cctype>

namespace bpp {

std::string StateValue::key() const {
    switch (kind) {
    case Kind::Int:
        return "i:" + std::to_string(number);
    case Kind::Bool:
        return boolean ? "i:1" : "i:0";
    case Kind::String: {
        std::string lower = text;
        std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) {
            return static_cast<char>(std::tolower(c));
        });
        return "s:" + lower;
    }
    }
    return {};
}

} // namespace bpp
