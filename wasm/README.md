# On-phone speech recognition: sherpa-onnx WASM

`asr.js` / `asr.wasm` are build artifacts (not in git). To recreate:

```sh
# WASM (single thread, SIMD), built from sherpa-onnx v1.13.8 in Docker, ~10 min
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/wasm:/src" -v "$PWD/wasm/out:/out" emscripten/emsdk:4.0.23 bash /src/build.sh
cp wasm/out/asr.js wasm/out/asr.wasm app/src/asr/sherpa/
```

Models are not served from this host: the phone downloads them straight from Hugging Face in the app's speech settings and keeps them in IndexedDB. The ready-made list is `BUILTIN` in `app/src/asr/modelStore.ts`; in the picker the user can also search Hugging Face or paste a repo link. The app recognizes the model kind from the file names (transducer, NeMo transducer/CTC, Whisper, SenseVoice, Paraformer; not streaming ones).

On by default; `VITE_STT_LOCAL=0` in `app/.env.local` falls back to the Whisper server.
`test/ru-sample.wav` is a 16 kHz mono sample (Windows SAPI voice) for checking recognition.

Note: `app/src/asr/sherpa/asr.js|wasm` are git-ignored, so a fresh clone must build them (step above) before `bun run build`, even with `VITE_STT_LOCAL=0`.
`asr_create(kind, ...)` in `asr.c` picks the model kind; rebuild the wasm after changing it (build cache: add `-v walkie-wasm-build:/tmp/build` to the docker command).
