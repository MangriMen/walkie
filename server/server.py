"""Push-to-talk Whisper server for G2 experiments.

Protocol (WebSocket, port 8765):
  client -> {"type":"start","lang":"ru"}          lang optional (auto-detect if omitted)
  client -> binary frames: PCM s16le, 16 kHz, mono
  client -> {"type":"end"}
  server -> {"type":"result","text":"...","lang":"ru","audio_ms":N,"ms":N}
  server -> {"type":"error","message":"..."}
"""
import asyncio, json, os, time
import numpy as np
import websockets
from faster_whisper import WhisperModel

MODEL = os.environ.get("WHISPER_MODEL", "large-v3-turbo")
DEVICE = os.environ.get("WHISPER_DEVICE", "cuda")
COMPUTE = os.environ.get("WHISPER_COMPUTE", "float16")
MAX_SECONDS = 60

print(f"Loading {MODEL} on {DEVICE} ({COMPUTE})...", flush=True)
model = WhisperModel(MODEL, device=DEVICE, compute_type=COMPUTE)
print("Model ready", flush=True)


def transcribe(pcm: bytes, lang):
    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    segments, info = model.transcribe(
        audio, language=lang, beam_size=1, condition_on_previous_text=False,
        vad_filter=True,  # drop silence/noise so Whisper does not invent text
    )
    return " ".join(s.text.strip() for s in segments).strip(), info.language


async def handler(ws):
    try:
        await session(ws)
    except websockets.ConnectionClosed:
        pass  # client left (app closed, network change)


async def session(ws):
    buf, lang = bytearray(), None
    async for msg in ws:
        if isinstance(msg, bytes):
            if len(buf) < MAX_SECONDS * 32000:
                buf += msg
            continue
        data = json.loads(msg)
        if data.get("type") == "start":
            buf, lang = bytearray(), data.get("lang") or None
        elif data.get("type") == "end":
            audio_ms = len(buf) // 32
            t0 = time.time()
            try:
                text, detected = await asyncio.to_thread(transcribe, bytes(buf), lang)
                out = {"type": "result", "text": text, "lang": detected,
                       "audio_ms": audio_ms, "ms": int((time.time() - t0) * 1000)}
            except Exception as e:  # noqa: BLE001
                out = {"type": "error", "message": str(e)}
            print(out, flush=True)
            await ws.send(json.dumps(out, ensure_ascii=False))
            buf = bytearray()


async def main():
    async with websockets.serve(handler, "0.0.0.0", 8765, max_size=2**22):
        await asyncio.Future()

asyncio.run(main())
