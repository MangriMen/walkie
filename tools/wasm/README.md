# On-phone speech recognition: sherpa-onnx WASM

`asr.js` / `asr.wasm` are build artifacts (not in git). To recreate (from the repo root):

```sh
# WASM (single thread, SIMD), built from sherpa-onnx v1.13.8 in Docker, ~10 min
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/tools/wasm:/src" -v "$PWD/tools/wasm/out:/out" emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62 bash /src/build.sh
cp tools/wasm/out/asr.js tools/wasm/out/asr.wasm apps/app/src/platform/sherpa/
```

Models are not served from this host: the phone downloads them straight from Hugging Face in the app's speech settings and keeps them in IndexedDB. The ready-made list is `BUILTIN` in `apps/app/src/features/speech/api/modelStore.ts`; in the picker the user can also search Hugging Face or paste a repo link. The app recognizes the model kind from the file names (transducer, NeMo transducer/CTC, Whisper, SenseVoice, Paraformer; not streaming ones).

`test/ru-sample.wav` is a 16 kHz mono sample (Windows SAPI voice) for checking recognition.

Note: `apps/app/src/platform/sherpa/asr.js|wasm` are git-ignored, so a fresh clone must build them (step above) before `bun run build`.
`asr_create(kind, ...)` in `asr.c` picks the model kind; rebuild the wasm after changing it (build cache: add `-v walkie-wasm-build:/tmp/build` to the docker command).
