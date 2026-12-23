#!/bin/sh
# Use Zig 0.13.0 with its built-in C compiler. No system SDK required.
set -eu
cd "$(dirname "$0")"/..
"${ZIG:-zig}" cc -O3 -msimd128 -mnontrapping-fptoint -mbulk-memory \
  -ffast-math -fno-math-errno -nostdlib -target wasm32-freestanding \
  -Wl,--no-entry,--export=init,--export=dirPtr,--export=base,--export=bandPtr,--export=colorPtr \
  -Wl,--export=layout,--export=project,--export=expose,--export=resolve \
  -Wl,--export=luminance,--export=diffuse,--export=filterFrame \
  -Wl,--strip-all -Wl,-z,stack-size=8192 tools/transfer.c -o transfer.wasm
