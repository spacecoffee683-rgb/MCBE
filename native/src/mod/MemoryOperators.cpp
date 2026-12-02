// LeviLamina 要求模组使用统一的内存分配运算符：这个 TU 负责覆写 operator new/delete
// 并导出 ll_memory_operator_overrided，加载器据此放行（否则会报“未使用统一的内存分配运算符”）。
#define LL_MEMORY_OPERATORS
#include "ll/api/memory/MemoryOperators.h"
