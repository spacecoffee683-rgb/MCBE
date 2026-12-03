#pragma once

#include <cstdint>
#include <string>
#include <string_view>

namespace bpp::io {

// 基岩版 NBT 是小端序；这里只实现 .mcstructure 需要的几种标签。
class NbtWriter {
public:
    std::string buffer;

    void u8(uint8_t v) { buffer.push_back(static_cast<char>(v)); }
    void i16(int16_t v) {
        u8(static_cast<uint8_t>(v & 0xFF));
        u8(static_cast<uint8_t>((v >> 8) & 0xFF));
    }
    void i32(int32_t v) {
        for (int i = 0; i < 4; ++i) u8(static_cast<uint8_t>((v >> (8 * i)) & 0xFF));
    }
    void i64(int64_t v) {
        for (int i = 0; i < 8; ++i) u8(static_cast<uint8_t>((v >> (8 * i)) & 0xFF));
    }

    void str(std::string_view s) {
        i16(static_cast<int16_t>(s.size()));
        buffer.append(s.data(), s.size());
    }

    static constexpr uint8_t TagEnd = 0;
    static constexpr uint8_t TagByte = 1;
    static constexpr uint8_t TagShort = 2;
    static constexpr uint8_t TagInt = 3;
    static constexpr uint8_t TagLong = 4;
    static constexpr uint8_t TagFloat = 5;
    static constexpr uint8_t TagDouble = 6;
    static constexpr uint8_t TagByteArray = 7;
    static constexpr uint8_t TagString = 8;
    static constexpr uint8_t TagList = 9;
    static constexpr uint8_t TagCompound = 10;

    void root() {
        u8(TagCompound);
        str("");
    }

    void beginCompound(std::string_view name) {
        u8(TagCompound);
        str(name);
    }
    void endCompound() { u8(TagEnd); }

    void tagByte(std::string_view name, int8_t v) {
        u8(TagByte);
        str(name);
        u8(static_cast<uint8_t>(v));
    }
    void tagInt(std::string_view name, int32_t v) {
        u8(TagInt);
        str(name);
        i32(v);
    }
    void tagString(std::string_view name, std::string_view v) {
        u8(TagString);
        str(name);
        str(v);
    }
    void tagByteArray(std::string_view name, std::string_view data) {
        u8(TagByteArray);
        str(name);
        i32(static_cast<int32_t>(data.size()));
        buffer.append(data.data(), data.size());
    }

    void beginList(std::string_view name, uint8_t elemType, int32_t count) {
        u8(TagList);
        str(name);
        u8(elemType);
        i32(count);
    }

    // 列表元素没有名字：compound 元素直接开始写标签，以 TagEnd 结束
    void listCompoundStart() {}

    // 列表里的 int 元素：直接写值
    void listIntValue(int32_t v) { i32(v); }

    // 列表里的 list 元素（嵌套列表）：元素类型 + 数量 + 内容（无名字）
    void listListStart(uint8_t elemType, int32_t count) {
        u8(elemType);
        i32(count);
    }
};

} // namespace bpp::io
