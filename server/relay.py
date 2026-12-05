"""Walkie relay: rooms by code, text messages with ids, catch-up by lastSeenId.

Protocol (WebSocket, port 8766), JSON text frames:
  client -> {"type":"join","room":"AB12","uid":123,"name":"Ann","lastSeenId":0,"epoch":"..."}
  server -> {"type":"joined","room":"AB12","epoch":"..."}
  server -> {"type":"msg","id":7,"uid":123,"name":"Ann","text":"...","ts":1700000000}   (backlog after lastSeenId, then live)
  client -> {"type":"ping"}   (server answers {"type":"pong"}; lets the client notice a dead link)
  client -> {"type":"leave"}  (explicit exit; the last one out deletes the room at once)
  client -> {"type":"say","text":"...","cid":5}  (server echoes it back to everyone, sender included, with the
            same cid; a say repeated with a cid already seen from this uid is dropped, so a client can
            safely resend what was not echoed before a reconnect)
  server -> {"type":"error","message":"..."}

Ids grow per room. `epoch` identifies the room's lifetime: if the server restarted, the
epoch changes and the client must drop its lastSeenId. State is in memory only.
"""
import asyncio, json, os, re, time
from collections import deque
import websockets

PORT = int(os.environ.get("RELAY_PORT", "8766"))
ROOM_RE = re.compile(r"^[A-Z0-9]{4,6}$")
HISTORY = 100        # messages kept per room for catch-up
MAX_TEXT = 500
MAX_ROOM_USERS = 20
MAX_ROOMS = 500
SAY_INTERVAL = 0.5   # min seconds between messages from one connection
EMPTY_TTL = 300      # grace after a dropped connection, so a reconnect keeps the history


class Room:
    def __init__(self):
        self.epoch = str(int(time.time() * 1000))
        self.next_id = 1
        self.history = deque(maxlen=HISTORY)
        self.clients = set()
        self.seen_cids = deque(maxlen=200)   # (uid, cid) of recent says, for resend dedupe
        self.empty_since = time.time()


rooms: dict[str, Room] = {}


async def sweep():
    while True:
        await asyncio.sleep(30)
        now = time.time()
        for code in [c for c, r in rooms.items() if not r.clients and now - r.empty_since > EMPTY_TTL]:
            del rooms[code]


async def handler(ws):
    room = None
    code = ""
    user = {}
    last_say = 0.0
    try:
        async for raw in ws:
            try:
                data = json.loads(raw)
            except (ValueError, TypeError):
                continue
            if not isinstance(data, dict):
                continue
            kind = data.get("type")
            if kind == "ping":
                await ws.send('{"type":"pong"}')
                continue
            if kind == "join" and room is None:
                code = str(data.get("room", "")).upper()
                if not ROOM_RE.match(code):
                    await ws.send(json.dumps({"type": "error", "message": "bad room code"}))
                    continue
                r = rooms.get(code)
                if r is None:
                    if len(rooms) >= MAX_ROOMS:
                        await ws.send(json.dumps({"type": "error", "message": "server busy"}))
                        continue
                    r = rooms[code] = Room()
                if len(r.clients) >= MAX_ROOM_USERS:
                    await ws.send(json.dumps({"type": "error", "message": "room is full"}))
                    continue
                uid = data.get("uid")
                name = " ".join(str(data.get("name", "")).split())[:32]   # no newlines/control gaps
                user = {"uid": uid if isinstance(uid, int) else 0, "name": name}
                last = data.get("lastSeenId")
                if data.get("epoch") != r.epoch or not isinstance(last, int):
                    last = 0
                room = r
                print(f"join {code} {user['name']!r} clients={len(r.clients) + 1} backlog_after={last}", flush=True)
                r.clients.add(ws)
                await ws.send(json.dumps({"type": "joined", "room": code, "epoch": r.epoch}))
                for m in r.history:
                    if m["id"] > last:
                        await ws.send(json.dumps(m, ensure_ascii=False))
            elif kind == "leave" and room is not None:
                room.clients.discard(ws)
                if not room.clients:
                    rooms.pop(code, None)
                room = None
            elif kind == "say" and room is not None:
                text = str(data.get("text", "")).strip()[:MAX_TEXT]
                now = time.monotonic()
                if not text or now - last_say < SAY_INTERVAL:
                    continue
                cid = data.get("cid")
                if isinstance(cid, int):
                    key = (user["uid"], cid)
                    if key in room.seen_cids:
                        continue
                    room.seen_cids.append(key)
                    user_cid = {"cid": cid}
                else:
                    user_cid = {}
                last_say = now
                msg = {"type": "msg", "id": room.next_id, **user, **user_cid, "text": text, "ts": int(time.time())}
                room.next_id += 1
                room.history.append(msg)
                out = json.dumps(msg, ensure_ascii=False)
                websockets.broadcast(room.clients, out)
    except websockets.ConnectionClosed:
        pass
    finally:
        if room is not None:
            room.clients.discard(ws)
            if not room.clients:
                room.empty_since = time.time()


async def main():
    asyncio.create_task(sweep())
    async with websockets.serve(handler, "0.0.0.0", PORT, max_size=2**14):
        print(f"Relay on :{PORT}", flush=True)
        await asyncio.Future()

asyncio.run(main())
