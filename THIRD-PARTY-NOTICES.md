# Third-party notices

Walkie itself is under the [MIT license](LICENSE). The app package (`.ehpk`) also contains the following third-party code under its own license.

| Component | Where it is used | License |
|---|---|---|
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (v1.13.8, built to WebAssembly, see [`tools/wasm/`](tools/wasm/README.md)) | on-device speech recognition | Apache-2.0 |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) (static libraries that sherpa-onnx downloads and links into `asr.wasm` at build time) | running the recognition models | MIT |
| [jsQR](https://github.com/cozmo/jsQR) | reading a room QR code from a photo | Apache-2.0 |

The text of the Apache License 2.0: <https://www.apache.org/licenses/LICENSE-2.0>.

The other bundled packages (Solid, `@noble/*`, `qrcode-generator`, the Even Hub SDK and others) are MIT licensed; see each package's `LICENSE` in `node_modules`.

Speech models are not part of the app. The phone downloads them from Hugging Face on request, and each model has its own license on its Hugging Face page.
