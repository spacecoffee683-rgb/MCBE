#include <cstdio>
#include <cstdint>
#include <string>

std::wstring utf8ToWide(std::string const& text) {
    std::wstring out; size_t i = 0;
    while (i < text.size()) {
        unsigned char c = (unsigned char)text[i]; unsigned int cp = 0; size_t extra = 0;
        if (c < 0x80) { cp = c; extra = 0; }
        else if ((c & 0xE0) == 0xC0) { cp = c & 0x1F; extra = 1; }
        else if ((c & 0xF0) == 0xE0) { cp = c & 0x0F; extra = 2; }
        else if ((c & 0xF8) == 0xF0) { cp = c & 0x07; extra = 3; }
        else { ++i; continue; }
        if (i + extra >= text.size()) break;
        for (size_t k = 1; k <= extra; ++k) cp = (cp << 6) | ((unsigned char)text[i+k] & 0x3F);
        i += extra + 1;
        if (cp <= 0xFFFF) out.push_back((wchar_t)cp);
        else { cp -= 0x10000; out.push_back((wchar_t)(0xD800 + (cp >> 10))); out.push_back((wchar_t)(0xDC00 + (cp & 0x3FF))); }
    }
    return out;
}
int fnv1a(std::string const& text) {
    std::wstring const wide = utf8ToWide(text); uint32_t hash = 2166136261u;
    for (wchar_t c : wide) { hash ^= (uint32_t)c & 0xFFFF; hash *= 16777619u; }
    return (int)hash;
}
int main(){ printf("%d\n", fnv1a("溺尸塔")); return 0; }
