#include "ll/api/memory/Memory.h"
#include "mc/client/multiplayer/ClientLevel.h"

void* probe_target() {
    return ll::memory::toFuncPtr(&ClientLevel::$_subTick);
}
