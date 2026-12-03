#include "mc/deps/input/InputHandler.h"
#include <string>
#include <functional>

void forceRegister(InputHandler* handler) {
    handler->registerButtonDownHandler(
        std::string("button.use"),
        std::function<void(::FocusImpact, ::IClientInstance&)>([](::FocusImpact, ::IClientInstance&) {}),
        false
    );
    handler->registerButtonUpHandler(
        std::string("button.use"),
        std::function<void(::FocusImpact, ::IClientInstance&)>([](::FocusImpact, ::IClientInstance&) {}),
        false
    );
}
