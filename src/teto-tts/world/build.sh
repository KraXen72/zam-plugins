#!/bin/sh
# Builds ../world-wasm.js. $1: WORLD at f8dd5fb289db6a7f7f704497752bf32b258f9151
# with OpenUtau's cpp/third_party/world.patch applied. Needs zig and node.
set -e
cd "$(dirname "$0")"
W="$1/src"
zig c++ -target wasm32-wasi -mexec-model=reactor -O3 -flto -msimd128 -fno-exceptions -fno-rtti -DNDEBUG -s -fvisibility=hidden -I"$W" \
  wl.cpp "$W/cheaptrick.cpp" "$W/common.cpp" "$W/d4c.cpp" "$W/fft.cpp" "$W/matlabfunctions.cpp" "$W/synthesis.cpp" \
  -Wl,--export=wl_new,--export=wl_free,--export=wl_analyze,--export=wl_synth -o wl.wasm
node -e 'const fs=require("fs");const b=fs.readFileSync("wl.wasm");console.log(b.length,"bytes, imports",WebAssembly.Module.imports(new WebAssembly.Module(b)).map(i=>i.module+"."+i.name).join(" "));fs.writeFileSync("../world-wasm.js","// Built from world/wl.cpp by world/build.sh.\nexport const WL_WASM = \""+b.toString("base64")+"\";\n")'
