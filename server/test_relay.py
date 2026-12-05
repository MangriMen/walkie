"""Smoke test for relay.py (run with the relay up): python test_relay.py"""
import asyncio, json, websockets

URL = "ws://127.0.0.1:8766"

async def recv(ws, n):
    return [json.loads(await asyncio.wait_for(ws.recv(), 3)) for _ in range(n)]

async def main():
    a = await websockets.connect(URL)
    await a.send(json.dumps({"type": "join", "room": "t1st", "uid": 1, "name": "A"}))
    joined, = await recv(a, 1)
    assert joined["type"] == "joined", joined
    b = await websockets.connect(URL)
    await b.send(json.dumps({"type": "join", "room": "T1ST", "uid": 2, "name": "B"}))
    await recv(b, 1)
    await a.send(json.dumps({"type": "say", "text": "привет"}))
    ma, = await recv(a, 1); mb, = await recv(b, 1)
    assert ma == mb and ma["id"] == 1 and ma["text"] == "привет", (ma, mb)
    await b.close()
    await asyncio.sleep(0.6)  # relay rate-limits to one message per 0.5 s
    await a.send(json.dumps({"type": "say", "text": "второе"}))
    await asyncio.sleep(0.6)
    await a.send(json.dumps({"type": "say", "text": "третье"}))
    await recv(a, 2)
    b = await websockets.connect(URL)  # reconnect, has seen id 1
    await b.send(json.dumps({"type": "join", "room": "T1ST", "uid": 2, "name": "B", "lastSeenId": 1, "epoch": joined["epoch"]}))
    got = await recv(b, 3)
    assert [m.get("id") for m in got[1:]] == [2, 3], got
    await b.close(); b = await websockets.connect(URL)  # stale epoch -> full history
    await b.send(json.dumps({"type": "join", "room": "T1ST", "lastSeenId": 3, "epoch": "old"}))
    assert len(await recv(b, 4)) == 4
    c = await websockets.connect(URL)
    await c.send(json.dumps({"type": "join", "room": "x"}))
    assert (await recv(c, 1))[0]["type"] == "error"
    # explicit leave by the last client deletes the room (and its history)
    d = await websockets.connect(URL)
    await d.send(json.dumps({"type": "join", "room": "LV01"})); await recv(d, 1)
    await d.send(json.dumps({"type": "say", "text": "secret"})); await recv(d, 1)
    await d.send(json.dumps({"type": "leave"})); await d.close()
    await asyncio.sleep(0.2)
    e = await websockets.connect(URL)
    await e.send(json.dumps({"type": "join", "room": "LV01"}))
    only, = await recv(e, 1)
    assert only["type"] == "joined"
    try:
        await asyncio.wait_for(e.recv(), 0.5); raise SystemExit("history leaked after leave")
    except asyncio.TimeoutError:
        pass
    # a say resent with the same cid (after a reconnect) is delivered once
    f = await websockets.connect(URL)
    await f.send(json.dumps({"type": "join", "room": "CID1", "uid": 5})); await recv(f, 1)
    await f.send(json.dumps({"type": "say", "text": "once", "cid": 77}))
    m, = await recv(f, 1); assert m["cid"] == 77, m
    await asyncio.sleep(0.6)
    await f.send(json.dumps({"type": "say", "text": "once", "cid": 77}))
    try:
        await asyncio.wait_for(f.recv(), 0.5); raise SystemExit("duplicate cid delivered")
    except asyncio.TimeoutError:
        pass
    print("OK")

asyncio.run(main())
