add_rules("mode.debug", "mode.release")

add_repositories("levimc-repo https://github.com/LiteLDev/xmake-repo.git")

option("target_type")
    set_default("client")
    set_showmenu(true)
    set_values("server", "client")
option_end()

add_requires("levilamina", {configs = {target_type = get_config("target_type")}})

if not has_config("vs_runtime") then
    set_runtimes("MD")
end

target("BlueprintPlusNative")
    set_kind("shared")
    set_languages("c++20")
    set_symbols("debug")
    if is_plat("windows") then
        add_defines("NOMINMAX", "UNICODE", "_HAS_CXX23=1")
        add_cxflags("/utf-8", "/EHsc")
    end
    add_packages("levilamina")
    add_includedirs("src")
    add_headerfiles("src/**.h")
    add_files("src/**.cpp")
target_end()
