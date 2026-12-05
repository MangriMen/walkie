"""Smoke test for relay.py (run with the relay up): python test_relay.py"""
import asyncio, json, websockets

URL = "ws://127.0.0.1:8766"

async def recv(ws, n):
    return [json.loads(await asyncio.wait_for(ws.recv(), 3)) for _ in range(n)]

async def silent(ws, why):
    """Nothing more must arrive."""
    try:
        await asyncio.wait_for(ws.recv(), 0.5)
        raise SystemExit(why)
    except asyncio.TimeoutError:
        pass


async def main():
    a = await websockets.connect(URL)
    await a.send(json.dumps({"type": "join", "room": "t1st0000", "uid": 1, "name": "A"}))
    joined, = await recv(a, 1)
    assert joined["type"] == "joined", joined
    b = await websockets.connect(URL)
    await b.send(json.dumps({"type": "join", "room": "T1ST0000", "uid": 2, "name": "B"}))
    await recv(b, 1)
    await a.send(json.dumps({"type": "say", "text": "привет"}))
    ma, = await recv(a, 1); mb, = await recv(b, 1)
    assert ma == mb and ma["id"] == 1 and ma["text"] == "привет", (ma, mb)
    await b.close()
    await a.send(json.dumps({"type": "say", "text": "второе"}))
    await a.send(json.dumps({"type": "say", "text": "третье"}))
    await recv(a, 2)
    b = await websockets.connect(URL)  # reconnect, has seen id 1
    await b.send(json.dumps({"type": "join", "room": "T1ST0000", "uid": 2, "name": "B", "lastSeenId": 1, "epoch": joined["epoch"]}))
    got = await recv(b, 3)
    assert [m.get("id") for m in got[1:]] == [2, 3], got
    await b.close(); b = await websockets.connect(URL)  # stale epoch -> full history
    await b.send(json.dumps({"type": "join", "room": "T1ST0000", "lastSeenId": 3, "epoch": "old"}))
    assert len(await recv(b, 4)) == 4
    c = await websockets.connect(URL)
    await c.send(json.dumps({"type": "join", "room": "x"}))
    assert (await recv(c, 1))[0]["type"] == "error"
    # explicit leave by the last client deletes the room (and its history)
    d = await websockets.connect(URL)
    await d.send(json.dumps({"type": "join", "room": "LV010000"})); await recv(d, 1)
    await d.send(json.dumps({"type": "say", "text": "secret"})); await recv(d, 1)
    await d.send(json.dumps({"type": "leave"})); await d.close()
    await asyncio.sleep(0.2)
    e = await websockets.connect(URL)
    await e.send(json.dumps({"type": "join", "room": "LV010000"}))
    only, = await recv(e, 1)
    assert only["type"] == "joined"
    await silent(e, "history leaked after leave")
    # a say resent with the same cid (after a reconnect) is delivered once
    f = await websockets.connect(URL)
    await f.send(json.dumps({"type": "join", "room": "CID10000", "uid": 5})); await recv(f, 1)
    await f.send(json.dumps({"type": "say", "text": "once", "cid": 77}))
    m, = await recv(f, 1); assert m["cid"] == 77, m
    await f.send(json.dumps({"type": "say", "text": "once", "cid": 77}))
    await silent(f, "duplicate cid delivered")
    # a client that dropped a moment ago may come back: the last leave must not wipe the room
    x = await websockets.connect(URL); y = await websockets.connect(URL)
    for c in (x, y): await c.send(json.dumps({"type": "join", "room": "DR010000"})); await recv(c, 1)
    await x.send(json.dumps({"type": "say", "text": "keep me"})); await recv(x, 1); await recv(y, 1)
    await x.close(); await asyncio.sleep(0.2)
    await y.send(json.dumps({"type": "leave"})); await asyncio.sleep(0.2)
    z = await websockets.connect(URL)
    await z.send(json.dumps({"type": "join", "room": "DR010000"}))
    got = await recv(z, 2); assert got[1]["text"] == "keep me", got
    # burst limit: 5 at once, then "slow down"
    w = await websockets.connect(URL)
    await w.send(json.dumps({"type": "join", "room": "BU010000"})); await recv(w, 1)
    for i in range(7): await w.send(json.dumps({"type": "say", "text": str(i)}))
    kinds = [m["type"] for m in await recv(w, 7)]
    assert kinds.count("msg") == 5 and kinds.count("error") == 2, kinds
    print("OK")

asyncio.run(main())
