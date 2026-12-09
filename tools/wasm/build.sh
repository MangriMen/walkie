#!/usr/bin/env bash
# Builds asr.js + asr.wasm (single thread, SIMD: the Even WebView is not crossOriginIsolated, so no SharedArrayBuffer).
# Run inside emscripten/emsdk:4.0.23 (see tools/wasm/README.md). Output goes to /out.
set -euo pipefail
# v1.13.8, pinned by commit: a tag can be moved, a commit cannot.
SHERPA_ONNX_COMMIT=11afbd009a7f8c08f4bcf2fc1b265d0df4670fbf
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${WORK:-/tmp/build}
mkdir -p "$WORK" /out
if [ ! -d "$WORK/sherpa-onnx" ]; then
  git init -q "$WORK/sherpa-onnx"
  git -C "$WORK/sherpa-onnx" fetch -q --depth 1 https://github.com/k2-fsa/sherpa-onnx.git "$SHERPA_ONNX_COMMIT"
  git -C "$WORK/sherpa-onnx" checkout -q FETCH_HEAD
fi
export SHERPA_ONNX_IS_USING_BUILD_WASM_SH=ON
emcmake cmake -S "$WORK/sherpa-onnx" -B "$WORK/build" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS=-msimd128 -DCMAKE_CXX_FLAGS=-msimd128 \
  -DBUILD_SHARED_LIBS=OFF -DSHERPA_ONNX_ENABLE_WASM=ON -DSHERPA_ONNX_ENABLE_C_API=ON \
  -DSHERPA_ONNX_ENABLE_TTS=OFF -DSHERPA_ONNX_ENABLE_SPEAKER_DIARIZATION=OFF -DSHERPA_ONNX_ENABLE_PYTHON=OFF \
  -DSHERPA_ONNX_ENABLE_TESTS=OFF -DSHERPA_ONNX_ENABLE_CHECK=OFF -DSHERPA_ONNX_ENABLE_PORTAUDIO=OFF \
  -DSHERPA_ONNX_ENABLE_JNI=OFF -DSHERPA_ONNX_ENABLE_WEBSOCKET=OFF -DSHERPA_ONNX_ENABLE_GPU=OFF \
  -DSHERPA_ONNX_ENABLE_BINARY=OFF -DSHERPA_ONNX_LINK_LIBSTDCPP_STATICALLY=OFF
cmake --build "$WORK/build" --target sherpa-onnx-c-api -j"$(nproc)"
emcc -O3 -msimd128 "$HERE/asr.c" -I"$WORK/sherpa-onnx" \
  "$WORK"/build/lib/*.a "$WORK"/build/_deps/onnxruntime-src/lib/*.a \
  -o /out/asr.js \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createSherpaModule -sENVIRONMENT=web,worker \
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=1920MB -sSTACK_SIZE=10MB -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_asr_create,_asr_recognize,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=FS,HEAPU8,HEAPF32,UTF8ToString,stringToNewUTF8
ls -l /out
