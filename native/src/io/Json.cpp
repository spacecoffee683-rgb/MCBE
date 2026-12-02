#include "io/Json.h"

#include <cctype>
#include <cstdlib>

namespace bpp::json {
namespace {

struct Parser {
    std::string_view text;
    size_t           pos{0};

    void skipSpace() {
        while (pos < text.size()) {
            char c = text[pos];
            if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
                ++pos;
            } else {
                break;
            }
        }
    }

    bool expect(char c) {
        skipSpace();
        if (pos >= text.size() || text[pos] != c) return false;
        ++pos;
        return true;
    }

    static void appendUtf8(std::string& out, unsigned int cp) {
        if (cp < 0x80) {
            out.push_back(static_cast<char>(cp));
        } else if (cp < 0x800) {
            out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        }
    }

    bool parseString(std::string& out) {
        if (!expect('"')) return false;
        out.clear();
        while (pos < text.size()) {
            char c = text[pos++];
            if (c == '"') return true;
            if (c != '\\') {
                out.push_back(c);
                continue;
            }
            if (pos >= text.size()) return false;
            char esc = text[pos++];
            switch (esc) {
            case '"':
            case '\\':
            case '/':
                out.push_back(esc);
                break;
            case 'b':
                out.push_back('\b');
                break;
            case 'f':
                out.push_back('\f');
                break;
            case 'n':
                out.push_back('\n');
                break;
            case 'r':
                out.push_back('\r');
                break;
            case 't':
                out.push_back('\t');
                break;
            case 'u': {
                if (pos + 4 > text.size()) return false;
                unsigned int cp = 0;
                for (int i = 0; i < 4; ++i) {
                    char h = text[pos++];
                    cp <<= 4;
                    if (h >= '0' && h <= '9') cp |= static_cast<unsigned int>(h - '0');
                    else if (h >= 'a' && h <= 'f') cp |= static_cast<unsigned int>(h - 'a' + 10);
                    else if (h >= 'A' && h <= 'F') cp |= static_cast<unsigned int>(h - 'A' + 10);
                    else return false;
                }
                appendUtf8(out, cp);
                break;
            }
            default:
                return false;
            }
        }
        return false;
    }

    bool parseNumber(double& out) {
        skipSpace();
        size_t start = pos;
        if (pos < text.size() && (text[pos] == '-' || text[pos] == '+')) ++pos;
        bool digits = false;
        while (pos < text.size() && std::isdigit(static_cast<unsigned char>(text[pos]))) {
            ++pos;
            digits = true;
        }
        if (pos < text.size() && text[pos] == '.') {
            ++pos;
            while (pos < text.size() && std::isdigit(static_cast<unsigned char>(text[pos]))) {
                ++pos;
                digits = true;
            }
        }
        if (!digits) return false;
        if (pos < text.size() && (text[pos] == 'e' || text[pos] == 'E')) {
            ++pos;
            if (pos < text.size() && (text[pos] == '-' || text[pos] == '+')) ++pos;
            while (pos < text.size() && std::isdigit(static_cast<unsigned char>(text[pos]))) ++pos;
        }
        std::string tmp(text.substr(start, pos - start));
        out = std::strtod(tmp.c_str(), nullptr);
        return true;
    }

    bool parseValue(Value& out) {
        skipSpace();
        if (pos >= text.size()) return false;

        char c = text[pos];
        if (c == '{') {
            ++pos;
            out.type = Value::Type::Object;
            skipSpace();
            if (pos < text.size() && text[pos] == '}') {
                ++pos;
                return true;
            }
            while (true) {
                std::string key;
                if (!parseString(key)) return false;
                if (!expect(':')) return false;
                Value child;
                if (!parseValue(child)) return false;
                out.object.emplace_back(std::move(key), std::move(child));
                skipSpace();
                if (pos < text.size() && text[pos] == ',') {
                    ++pos;
                    continue;
                }
                return expect('}');
            }
        }

        if (c == '[') {
            ++pos;
            out.type = Value::Type::Array;
            skipSpace();
            if (pos < text.size() && text[pos] == ']') {
                ++pos;
                return true;
            }
            while (true) {
                Value child;
                if (!parseValue(child)) return false;
                out.array.push_back(std::move(child));
                skipSpace();
                if (pos < text.size() && text[pos] == ',') {
                    ++pos;
                    continue;
                }
                return expect(']');
            }
        }

        if (c == '"') {
            out.type = Value::Type::String;
            return parseString(out.string);
        }

        if (text.substr(pos, 4) == "true") {
            pos += 4;
            out.type    = Value::Type::Bool;
            out.boolean = true;
            return true;
        }
        if (text.substr(pos, 5) == "false") {
            pos += 5;
            out.type    = Value::Type::Bool;
            out.boolean = false;
            return true;
        }
        if (text.substr(pos, 4) == "null") {
            pos += 4;
            out.type = Value::Type::Null;
            return true;
        }

        out.type = Value::Type::Number;
        return parseNumber(out.number);
    }
};

} // namespace

Value const* Value::find(std::string_view key) const {
    if (type != Type::Object) return nullptr;
    for (auto const& [k, v] : object) {
        if (k == key) return &v;
    }
    return nullptr;
}

Value const* Value::at(size_t index) const {
    if (type != Type::Array || index >= array.size()) return nullptr;
    return &array[index];
}

size_t Value::count() const {
    if (type == Type::Array) return array.size();
    if (type == Type::Object) return object.size();
    return 0;
}

double Value::asNumber(double fallback) const {
    if (type == Type::Number) return number;
    if (type == Type::Bool) return boolean ? 1.0 : 0.0;
    return fallback;
}

int Value::asInt(int fallback) const {
    if (type == Type::Number) return static_cast<int>(number);
    if (type == Type::Bool) return boolean ? 1 : 0;
    return fallback;
}

bool Value::asBool(bool fallback) const {
    if (type == Type::Bool) return boolean;
    if (type == Type::Number) return number != 0.0;
    return fallback;
}

std::string Value::asString(std::string fallback) const {
    if (type == Type::String) return string;
    return fallback;
}

std::optional<Value> parse(std::string_view text) {
    Parser parser{text};
    Value  root;
    if (!parser.parseValue(root)) return std::nullopt;
    parser.skipSpace();
    if (parser.pos != text.size()) return std::nullopt;
    return root;
}

} // namespace bpp::json
