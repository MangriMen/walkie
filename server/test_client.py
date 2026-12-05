"""Send a 16 kHz mono s16le WAV (or raw .pcm) to the server: python3 test_client.py file.wav [lang] [url]"""
import asyncio, json, sys, wave
import websockets

path = sys.argv[1]
lang = sys.argv[2] if len(sys.argv) > 2 else "ru"
url = sys.argv[3] if len(sys.argv) > 3 else "ws://localhost:8765"
if path.endswith(".wav"):
    with wave.open(path) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2), "need 16kHz mono s16"
        pcm = w.readframes(w.getnframes())
else:
    pcm = open(path, "rb").read()


async def main():
    async with websockets.connect(url) as ws:
        await ws.send(json.dumps({"type": "start", "lang": lang}))
        for i in range(0, len(pcm), 3200):
            await ws.send(pcm[i:i + 3200])
        await ws.send(json.dumps({"type": "end"}))
        print(await ws.recv())

asyncio.run(main())
