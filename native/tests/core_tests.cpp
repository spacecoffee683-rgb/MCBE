// 纯算法单测（不依赖游戏/LeviLamina），用 cl 直接编译即可运行。
#include "core/Geometry.h"
#include "core/Schematic.h"
#include "core/States.h"
#include "core/Types.h"
#include "core/Verify.h"

#include <cmath>
#include <cstdio>

using namespace bpp;

static int g_checks = 0;
static int g_failed = 0;

#define CHECK(cond, what)                                                                                              \
    do {                                                                                                               \
        ++g_checks;                                                                                                    \
        if (!(cond)) {                                                                                                 \
            ++g_failed;                                                                                                \
            std::printf("FAIL %s  line %d\n", what, __LINE__);                                                         \
        } else {                                                                                                       \
            std::printf("ok   %s\n", what);                                                                            \
        }                                                                                                              \
    } while (0)

int main() {
    // 1. 索引顺序（用溺尸塔里 5 个方块实体反推出来的）
    CHECK((blockIndex({64, 20, 64}, 44, 2, 0) == 56448), "索引顺序 x*(sy*sz)+y*sz+z");
    CHECK((blockIndex({9, 10, 8}, 0, 1, 0) == 8), "索引顺序（村庄结构方块）");

    // 2. RLE
    {
        auto v = decodeRle({-1, 4, 2, 2}, 6);
        CHECK((v.size() == 6 && v[0] == -1 && v[3] == -1 && v[4] == 2 && v[5] == 2), "RLE 解码");
        auto short_rle = decodeRle({1, 2}, 5);
        CHECK((short_rle[2] == -1 && short_rle[4] == -1), "RLE 不足时补 -1");
    }

    // 3. 包围盒
    {
        auto s90 = worldSize({5, 3, 7}, 90);
        auto s180 = worldSize({5, 3, 7}, 180);
        CHECK((s90[0] == 7 && s90[1] == 3 && s90[2] == 5), "旋转 90 的包围盒");
        CHECK((s180[0] == 5 && s180[1] == 3 && s180[2] == 7), "旋转 180 的包围盒");
    }

    // 4. 坐标往返（12 组合 × 5 点）
    {
        int bad = 0;
        for (int rot : {0, 90, 180, 270}) {
            for (auto mirror : {Mirror::None, Mirror::X, Mirror::Z}) {
                auto points = {std::array<int, 3>{0, 0, 0}, {4, 0, 0}, {0, 0, 6}, {4, 2, 6}, {2, 1, 3}};
                for (auto p : points) {
                    auto w = localToWorldOffset({5, 3, 7}, rot, mirror, p[0], p[1], p[2]);
                    auto back = worldToLocal({0, 0, 0}, {5, 3, 7}, rot, mirror, w[0], w[1], w[2]);
                    if (!back || *back != p) ++bad;
                }
            }
        }
        CHECK((bad == 0), "12 种旋转/镜像组合坐标往返");
    }

    // 5. 状态变换
    {
        StateMap stair{{"weirdo_direction", StateValue::makeInt(3)}, {"upside_down_bit", StateValue::makeInt(0)}};
        auto     east    = transformStates(stair, 90, Mirror::None).states;
        int      eastDir = -1;
        for (auto const& [k, v] : east) {
            if (k == "weirdo_direction") eastDir = static_cast<int>(v.number);
        }
        CHECK((eastDir == 0), "楼梯 北->东");

        auto south    = transformStates(east, 90, Mirror::None).states;
        int  southDir = -1;
        for (auto const& [k, v] : south) {
            if (k == "weirdo_direction") southDir = static_cast<int>(v.number);
        }
        CHECK((southDir == 2), "楼梯 东->南");

        StateMap facing{{"facing_direction", StateValue::makeInt(5)}};
        auto     mirrored = transformStates(facing, 0, Mirror::X).states;
        int      fd       = -1;
        for (auto const& [k, v] : mirrored) {
            if (k == "facing_direction") fd = static_cast<int>(v.number);
        }
        CHECK((fd == 4), "镜像 东->西");

        StateMap corner{{"corner", StateValue::makeString("north_east")}};
        auto     c = transformStates(corner, 0, Mirror::X).states;
        CHECK((!c.empty() && c[0].second.text == "north_west"), "镜像 角 东北->西北");

        StateMap axis{{"pillar_axis", StateValue::makeString("x")}};
        auto     axis90  = transformStates(axis, 90, Mirror::None).states;
        auto     axis180 = transformStates(axis, 180, Mirror::None).states;
        CHECK((axis90[0].second.text == "z"), "轴向 x->z");
        CHECK((axis180[0].second.text == "x"), "轴向 180 不变");

        StateMap unknown{{"direction", StateValue::makeInt(2)}};
        auto     u = transformStates(unknown, 90, Mirror::None);
        CHECK((u.unknown.size() == 1 && u.unknown[0] == "direction"), "未知方向状态被标记");
    }

    // 6. 层视图
    {
        LayerView only{Axis::Y, 5, false, LayerMode::Only};
        CHECK(layerShown(only, 0, 5, 0), "仅此层 y=5 显示");
        CHECK((!layerShown(only, 0, 4, 0)), "仅此层 y=4 隐藏");

        LayerView upto{Axis::Y, 5, false, LayerMode::UpTo};
        CHECK(layerShown(upto, 0, 3, 0), "到此层 y=3 显示");
        CHECK((!layerShown(upto, 0, 6, 0)), "到此层 y=6 隐藏");

        LayerView high{Axis::Y, 5, true, LayerMode::UpTo};
        CHECK(layerShown(high, 0, 6, 0), "高侧 y=6 显示");
        CHECK((!layerShown(high, 0, 3, 0)), "高侧 y=3 隐藏");
    }

    // 7. 分类
    {
        auto ignore = buildIgnoreSet(false, false, true);
        CHECK((classify(PaletteEntry{"minecraft:air", {}}, "minecraft:air", {}, ignore).kind == BlockKind::Correct),
              "空气对空气=正确");
        CHECK((classify(PaletteEntry{"minecraft:air", {}}, "minecraft:stone", {}, ignore).kind == BlockKind::Extra),
              "空气处有方块=多余");
        CHECK((classify(PaletteEntry{"minecraft:stone", {}}, "minecraft:air", {}, ignore).kind == BlockKind::Missing),
              "缺方块=未放置");
        CHECK((classify(PaletteEntry{"minecraft:stone", {}}, "minecraft:dirt", {}, ignore).kind == BlockKind::WrongBlock),
              "方块不同");
        CHECK((classify(PaletteEntry{"minecraft:structure_block", {}}, "minecraft:air", {}, ignore).kind
               == BlockKind::Skipped),
              "结构方块跳过");

        StateMap expected{{"weirdo_direction", StateValue::makeInt(1)}};
        StateMap actual{{"weirdo_direction", StateValue::makeInt(2)}};
        auto     res =
            classify(PaletteEntry{"minecraft:oak_stairs", expected}, "minecraft:oak_stairs", actual, ignore);
        CHECK((res.kind == BlockKind::WrongState && res.differingStates.size() == 1), "状态不同");

        StateMap actualBool{{"weirdo_direction", StateValue::makeBool(true)}};
        auto     res2 = classify(
            PaletteEntry{"minecraft:oak_stairs", {{"weirdo_direction", StateValue::makeInt(1)}}},
            "minecraft:oak_stairs",
            actualBool,
            ignore
        );
        CHECK((res2.kind == BlockKind::Correct), "1 与 true 等价");
    }

    // 8. 原点保护
    {
        Stats good{900, 0, 0, 0, 0, 0, 0, 1000};
        Stats bad{10, 0, 0, 0, 0, 0, 0, 1000};
        Stats tiny{0, 0, 0, 0, 0, 0, 0, 100};
        Stats half{50, 0, 0, 0, 0, 0, 0, 200};
        CHECK((!isSuspicious(good)), "正常进度不触发保护");
        CHECK(isSuspicious(bad), "几乎全错触发保护");
        CHECK((!isSuspicious(tiny)), "样本太小不触发");
        CHECK((std::fabs(matchRatio(half) - 0.25) < 1e-9), "比例计算");
    }

    // 9. expectedAt + 旋转
    {
        Schematic s;
        s.size    = {3, 1, 2};
        s.palette = {PaletteEntry{"minecraft:stone", {}}, PaletteEntry{"minecraft:air", {}}};
        s.layers.push_back({0, 1, 0, 1, 0, 1});

        Placement p;
        p.origin = {0, 0, 0};

        auto hit = expectedAt(s, s.palette, p, 0, 0, 0);
        CHECK((hit && hit->entry.id == "minecraft:stone"), "expectedAt 取到石头");
        auto air = expectedAt(s, s.palette, p, 0, 0, 1);
        CHECK((air && air->entry.id == "minecraft:air"), "expectedAt 取到空气");
        auto outside = expectedAt(s, s.palette, p, 9, 0, 0);
        CHECK((!outside), "越界返回空");

        Placement rotated = p;
        rotated.rotationDeg = 90;
        auto r0 = expectedAt(s, s.palette, rotated, 0, 0, 0);
        CHECK(r0.has_value(), "旋转后原点仍在范围内");
        auto rOut = expectedAt(s, s.palette, rotated, 2, 0, 0);
        CHECK((!rOut), "旋转后越界");
    }

    std::printf("\n%d 项检查，%d 失败\n", g_checks, g_failed);
    return g_failed == 0 ? 0 : 1;
}
