"""Second participant for testing with one pair of glasses.
Usage: python chat_client.py ROOM [name]   (relay on ws://127.0.0.1:8766; type a line + Enter to send)"""
import asyncio, json, sys
import websockets

room = sys.argv[1]
name = sys.argv[2] if len(sys.argv) > 2 else "PC"

async def main():
    async with websockets.connect("ws://127.0.0.1:8766") as ws:
        await ws.send(json.dumps({"type": "join", "room": room, "uid": 999, "name": name}))
        async def reader():
            async for raw in ws:
                m = json.loads(raw)
                if m["type"] == "msg":
                    print(f'[{m["id"]}] {m["name"]}: {m["text"]}', flush=True)
                else:
                    print(m, flush=True)
        task = asyncio.create_task(reader())
        loop = asyncio.get_running_loop()
        while True:
            line = await loop.run_in_executor(None, sys.stdin.readline)
            if not line:
                break
            if line.strip():
                await ws.send(json.dumps({"type": "say", "text": line.strip()}))
        task.cancel()

asyncio.run(main())
