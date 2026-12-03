#include "ll/api/memory/Memory.h"
#include "mc/server/ServerLevel.h"

void* probe_target() {
    return ll::memory::toFuncPtr(&ServerLevel::$_subTick);
}
