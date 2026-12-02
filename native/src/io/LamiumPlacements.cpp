#include "io/LamiumPlacements.h"

#include "io/Json.h"

#include <fstream>
#include <sstream>

namespace bpp::io {

int rotationDegrees(int rotation) {
    int r = rotation % 4;
    if (r < 0) r += 4;
    return r * 90;
}

char const* mirrorName(int mirror) {
    switch (mirror) {
    case 1:
        return "x";
    case 2:
        return "z";
    default:
        return "none";
    }
}

std::optional<PlacementFile> readPlacementsFile(std::filesystem::path const& file) {
    std::ifstream input(file, std::ios::binary);
    if (!input) return std::nullopt;

    std::ostringstream buffer;
    buffer << input.rdbuf();
    std::string const text = buffer.str();
    if (text.empty()) return std::nullopt;

    auto root = json::parse(text);
    if (!root || root->type != json::Value::Type::Object) return std::nullopt;

    PlacementFile out;
    if (auto const* selected = root->find("selected"); selected && selected->type == json::Value::Type::Number) {
        out.selected = selected->asInt(0);
    }

    auto const* placements = root->find("placements");
    if (!placements || placements->type != json::Value::Type::Array) return out;

    for (auto const& item : placements->array) {
        if (item.type != json::Value::Type::Object) continue;
        PlacementRecord record;
        if (auto const* v = item.find("file")) record.file = v->asString();
        if (auto const* v = item.find("name")) record.name = v->asString();
        if (auto const* v = item.find("x")) record.x = v->asInt();
        if (auto const* v = item.find("y")) record.y = v->asInt();
        if (auto const* v = item.find("z")) record.z = v->asInt();
        if (auto const* v = item.find("rotation")) record.rotation = v->asInt();
        if (auto const* v = item.find("mirror")) record.mirror = v->asInt();
        if (auto const* v = item.find("dimension")) record.dimension = v->asInt();
        if (auto const* v = item.find("visible")) record.visible = v->asBool(true);
        out.placements.push_back(std::move(record));
    }
    return out;
}

} // namespace bpp::io
