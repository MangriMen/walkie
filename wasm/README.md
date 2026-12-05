# On-phone speech recognition assets (sherpa-onnx WASM + Russian model)

Both are build artifacts (not in git). To recreate:

```sh
# 1. WASM (single thread, SIMD), built from sherpa-onnx v1.13.8 in Docker, ~10 min
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/wasm:/src" -v "$PWD/wasm/out:/out" emscripten/emsdk:4.0.23 bash /src/build.sh
cp wasm/out/asr.js wasm/out/asr.wasm app/src/asr/sherpa/

# 2. Models served to phones (they download them from the host in the app's Speech settings).
#    Russian: sherpa-onnx small zipformer ru (alphacep/vosk-model-small-ru, Apache-2.0), ~27 MB
mkdir -p app/public/models/ru-small && cd app/public/models/ru-small
B=https://huggingface.co/alphacep/vosk-model-small-ru/resolve/4d68c401
for f in am/encoder.int8.onnx am/decoder.onnx am/joiner.int8.onnx lang/tokens.txt; do curl -sLO "$B/$f"; done

#    English (Apache-2.0, ~28 MB), same file names:
mkdir -p ../en-small && cd ../en-small
B=https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-small-en-2023-06-26/resolve/main
curl -sLo encoder.int8.onnx $B/encoder-epoch-99-avg-1.int8.onnx; curl -sLo decoder.onnx $B/decoder-epoch-99-avg-1.onnx
curl -sLo joiner.int8.onnx $B/joiner-epoch-99-avg-1.int8.onnx; curl -sLo tokens.txt $B/tokens.txt
```
The ready-made list is `BUILTIN` in `app/src/asr/modelStore.ts`: the two above come from this host, the rest (Whisper, GigaAM, ...) straight from Hugging Face. In the picker the user can also search Hugging Face or paste a repo link; the app recognizes the model kind from the file names (transducer, NeMo transducer/CTC, Whisper, SenseVoice, Paraformer; not streaming ones). The phone stores downloaded models in IndexedDB.

On by default; `VITE_STT_LOCAL=0` in `app/.env.local` falls back to the Whisper server.
`test/ru-sample.wav` is a 16 kHz mono sample (Windows SAPI voice) for checking recognition.

Note: `app/src/asr/sherpa/asr.js|wasm` and `app/public/models/` are git-ignored, so a fresh clone must create them (steps above) before `bun run build`, even with `VITE_STT_LOCAL=0`.
`asr_create(kind, ...)` in `asr.c` picks the model kind; rebuild the wasm after changing it (build cache: add `-v walkie-wasm-build:/tmp/build` to the docker command).
