# On-phone speech recognition assets (sherpa-onnx WASM + Russian model)

Both are build artifacts (not in git). To recreate:

```sh
# 1. WASM (single thread, SIMD), built from sherpa-onnx v1.13.8 in Docker, ~10 min
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/wasm:/src" -v "$PWD/wasm/out:/out" emscripten/emsdk:4.0.23 bash /src/build.sh
cp wasm/out/asr.js wasm/out/asr.wasm app/src/asr/sherpa/

# 2. Model: sherpa-onnx small zipformer ru (alphacep/vosk-model-small-ru, Apache-2.0), ~27 MB
mkdir -p app/public/models/ru-small && cd app/public/models/ru-small
B=https://huggingface.co/alphacep/vosk-model-small-ru/resolve/4d68c401
for f in am/encoder.int8.onnx am/decoder.onnx am/joiner.int8.onnx lang/tokens.txt; do curl -sLO "$B/$f"; done
```

On by default; `VITE_STT_LOCAL=0` in `app/.env.local` falls back to the Whisper server.
`test/ru-sample.wav` is a 16 kHz mono sample (Windows SAPI voice) for checking recognition.

Note: `app/src/asr/sherpa/asr.js|wasm` and `app/public/models/` are git-ignored, so a fresh clone must create them (steps above) before `bun run build`, even with `VITE_STT_LOCAL=0`.
`asr.c` got NULL checks after the last wasm build; rebuild when convenient (the JS side already guards against a missing recognizer).
