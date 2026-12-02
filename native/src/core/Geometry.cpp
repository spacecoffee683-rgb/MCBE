#include "core/Geometry.h"

#include <algorithm>
#include <cmath>

namespace bpp {

int normalizeRotation(int rotationDeg) {
    int r = static_cast<int>(std::llround(static_cast<double>(rotationDeg) / 90.0)) * 90;
    r %= 360;
    if (r < 0) r += 360;
    return r;
}

Mirror normalizeMirror(std::string const& mirror) {
    if (mirror == "x" || mirror == "X") return Mirror::X;
    if (mirror == "z" || mirror == "Z") return Mirror::Z;
    return Mirror::None;
}

std::array<int, 3> worldSize(std::array<int, 3> const& size, int rotationDeg) {
    bool odd = (normalizeRotation(rotationDeg) / 90) % 2 == 1;
    if (odd) return {size[2], size[1], size[0]};
    return size;
}

std::array<int, 3> localToWorldOffset(
    std::array<int, 3> const& size,
    int                       rotationDeg,
    Mirror                    mirror,
    int                       lx,
    int                       ly,
    int                       lz
) {
    int const sx = size[0];
    int const sz = size[2];

    int px = (mirror == Mirror::X) ? sx - 1 - lx : lx;
    int pz = (mirror == Mirror::Z) ? sz - 1 - lz : lz;

    int dims[2] = {sx, sz};
    int steps   = normalizeRotation(rotationDeg) / 90;
    for (int i = 0; i < steps; ++i) {
        int const nx = dims[1] - 1 - pz;
        int const nz = px;
        px           = nx;
        pz           = nz;
        std::swap(dims[0], dims[1]);
    }
    return {px, ly, pz};
}

std::optional<std::array<int, 3>> worldToLocal(
    std::array<int, 3> const& origin,
    std::array<int, 3> const& size,
    int                       rotationDeg,
    Mirror                    mirror,
    int                       wx,
    int                       wy,
    int                       wz
) {
    int px = wx - origin[0];
    int pz = wz - origin[2];
    int ly = wy - origin[1];
    if (ly < 0 || ly >= size[1]) return std::nullopt;

    auto ws = worldSize(size, rotationDeg);
    int  dx = ws[0];
    int  dz = ws[2];

    int steps = normalizeRotation(rotationDeg) / 90;
    for (int i = 0; i < steps; ++i) {
        int const nx = pz;
        int const nz = dx - 1 - px;
        px           = nx;
        pz           = nz;
        std::swap(dx, dz);
    }

    if (mirror == Mirror::X) px = size[0] - 1 - px;
    if (mirror == Mirror::Z) pz = size[2] - 1 - pz;

    if (px < 0 || px >= size[0] || pz < 0 || pz >= size[2]) return std::nullopt;
    return std::array<int, 3>{px, ly, pz};
}

bool layerShown(LayerView const& layer, int lx, int ly, int lz) {
    if (layer.mode == LayerMode::All) return true;
    int v = layer.axis == Axis::X ? lx : (layer.axis == Axis::Z ? lz : ly);
    if (layer.mode == LayerMode::Only) return v == layer.cut;
    return layer.keepHigh ? v >= layer.cut : v <= layer.cut;
}

} // namespace bpp
