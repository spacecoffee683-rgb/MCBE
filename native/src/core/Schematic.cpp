#include "core/Schematic.h"

#include "core/Geometry.h"

namespace bpp {

int blockIndex(std::array<int, 3> const& size, int x, int y, int z) {
    return x * (size[1] * size[2]) + y * size[2] + z;
}

std::vector<int32_t> decodeRle(std::vector<int32_t> const& rle, size_t total) {
    std::vector<int32_t> out(total, -1);
    size_t               at = 0;
    for (size_t i = 0; i + 1 < rle.size(); i += 2) {
        int32_t value = rle[i];
        int32_t count = rle[i + 1];
        if (count <= 0) continue;
        size_t end = at + static_cast<size_t>(count);
        if (end > total) end = total;
        for (size_t k = at; k < end; ++k) out[k] = value;
        at = end;
        if (at >= total) break;
    }
    return out;
}

std::optional<PaletteEntry> rawEntryAt(Schematic const& schematic, int lx, int ly, int lz, bool liquids) {
    if (lx < 0 || ly < 0 || lz < 0) return std::nullopt;
    if (lx >= schematic.size[0] || ly >= schematic.size[1] || lz >= schematic.size[2]) return std::nullopt;
    if (schematic.layers.empty()) return std::nullopt;

    int const base = blockIndex(schematic.size, lx, ly, lz);
    int32_t   i0   = schematic.layers[0][static_cast<size_t>(base)];
    std::optional<PaletteEntry> entry;
    if (i0 >= 0 && static_cast<size_t>(i0) < schematic.palette.size()) entry = schematic.palette[static_cast<size_t>(i0)];

    if (!liquids || schematic.layers.size() < 2) return entry;

    int32_t i1 = schematic.layers[1][static_cast<size_t>(base)];
    if (i1 < 0 || static_cast<size_t>(i1) >= schematic.palette.size()) return entry;
    auto const& liquid = schematic.palette[static_cast<size_t>(i1)];
    if (!entry || isAirId(entry->id)) return liquid;
    return entry;
}

std::optional<Expected> expectedAt(
    Schematic const&                 schematic,
    std::vector<PaletteEntry> const& palette,
    Placement const&                 placement,
    int                              wx,
    int                              wy,
    int                              wz
) {
    auto local = worldToLocal(placement.origin, schematic.size, placement.rotationDeg, placement.mirror, wx, wy, wz);
    if (!local) return std::nullopt;

    Expected out;
    out.local = *local;
    if (!layerShown(placement.layer, out.local[0], out.local[1], out.local[2])) {
        out.hidden = true;
        return out;
    }

    int const base = blockIndex(schematic.size, out.local[0], out.local[1], out.local[2]);
    int32_t   idx  = schematic.layers[0][static_cast<size_t>(base)];

    if (placement.liquids && schematic.layers.size() > 1) {
        int32_t liquid = schematic.layers[1][static_cast<size_t>(base)];
        if (liquid >= 0) {
            bool baseAir = idx < 0 || (static_cast<size_t>(idx) < schematic.palette.size()
                                       && isAirId(schematic.palette[static_cast<size_t>(idx)].id));
            if (baseAir) idx = liquid;
        }
    }

    if (idx < 0 || static_cast<size_t>(idx) >= palette.size()) {
        out.entry = PaletteEntry{"minecraft:air", {}};
    } else {
        out.entry = palette[static_cast<size_t>(idx)];
    }
    return out;
}

} // namespace bpp
