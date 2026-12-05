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
import asyncio, json, mimetypes, os, re, time
from http import HTTPStatus
from pathlib import Path
from collections import deque
import websockets
from websockets.datastructures import Headers
from websockets.http11 import Response

PORT = int(os.environ.get("RELAY_PORT", "8766"))
ROOM_RE = re.compile(r"^[A-Z0-9]{4,6}$")
HISTORY = 100        # messages kept per room for catch-up
MAX_TEXT = 500
MAX_ROOM_USERS = 20
MAX_ROOMS = 500
SAY_BURST = 5        # token bucket per connection: up to 5 messages at once (resends after a reconnect), then
SAY_RATE = 2.0       # ... 2 per second
_static = os.environ.get("RELAY_STATIC")
STATIC = Path(_static).resolve() if _static else None   # LAN mode: also serve the built app (dist/) over HTTP
mimetypes.add_type("application/wasm", ".wasm")
EMPTY_TTL = 300      # grace after a dropped connection, so a reconnect keeps the history


class Room:
    def __init__(self):
        self.epoch = str(int(time.time() * 1000))
        self.next_id = 1
        self.history = deque(maxlen=HISTORY)
        self.clients = set()
        self.seen_cids = deque(maxlen=200)   # (uid, cid) of recent says, for resend dedupe
        self.empty_since = time.time()
        self.last_drop = 0.0   # last time a client vanished without `leave` (it may come back)


rooms: dict[str, Room] = {}


async def sweep():
    while True:
        await asyncio.sleep(30)
        now = time.time()
        for code in [c for c, r in rooms.items() if not r.clients and now - r.empty_since > EMPTY_TTL]:
            del rooms[code]


async def send_error(ws, message):
    await ws.send(json.dumps({"type": "error", "message": message}))


async def handler(ws):
    room = None
    code = ""
    user = {}
    tokens, refilled = float(SAY_BURST), time.monotonic()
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
                    await send_error(ws, "bad room code")
                    continue
                r = rooms.get(code)
                if r is None:
                    if len(rooms) >= MAX_ROOMS:
                        await send_error(ws, "server busy")
                        continue
                    r = rooms[code] = Room()
                if len(r.clients) >= MAX_ROOM_USERS:
                    await send_error(ws, "room is full")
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
                    # someone who dropped a moment ago (sleeping phone) may still come back for the history
                    if time.time() - room.last_drop > EMPTY_TTL and rooms.get(code) is room:
                        del rooms[code]
                    else:
                        room.empty_since = time.time()
                room = None
            elif kind == "say" and room is not None:
                text = str(data.get("text", "")).strip()[:MAX_TEXT]
                now = time.monotonic()
                tokens = min(SAY_BURST, tokens + (now - refilled) * SAY_RATE)
                refilled = now
                if not text:
                    continue
                if tokens < 1:
                    await send_error(ws, "slow down")
                    continue
                cid = data.get("cid")
                if isinstance(cid, int):
                    if (user["uid"], cid) in room.seen_cids:
                        continue
                    room.seen_cids.append((user["uid"], cid))
                tokens -= 1
                msg = {"type": "msg", "id": room.next_id, **user, "text": text, "ts": int(time.time())}
                if isinstance(cid, int):
                    msg["cid"] = cid
                room.next_id += 1
                room.history.append(msg)
                out = json.dumps(msg, ensure_ascii=False)
                websockets.broadcast(room.clients, out)
    except websockets.ConnectionClosed:
        pass
    finally:
        if room is not None:
            room.clients.discard(ws)
            room.last_drop = time.time()
            if not room.clients:
                room.empty_since = room.last_drop


async def serve_static(connection, request):
    """Plain GET (not a WebSocket upgrade): serve the built app, so one port gives page + relay."""
    if STATIC is None or request.headers.get("Upgrade", "").lower() == "websocket":
        return None
    path = request.path.split("?")[0]
    f = (STATIC / path.lstrip("/")).resolve()
    if f.is_dir():
        f = f / "index.html"
    if not f.is_file() or STATIC not in f.parents:
        return connection.respond(HTTPStatus.NOT_FOUND, "not found\n")
    st = f.stat()
    etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
    # only the hashed bundles are immutable; models keep their file name, so they are revalidated (304 via ETag)
    cache = "public, max-age=31536000, immutable" if path.startswith("/assets/") else "no-cache"
    headers = [("ETag", etag), ("Cache-Control", cache)]
    if request.headers.get("If-None-Match") == etag:
        return Response(304, "Not Modified", Headers(headers), b"")
    body = await asyncio.to_thread(f.read_bytes)   # do not stall the event loop (pings of all rooms)
    ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
    headers += [("Content-Type", ctype), ("Content-Length", str(len(body)))]
    return Response(200, "OK", Headers(headers), body)


async def main():
    asyncio.create_task(sweep())
    async with websockets.serve(handler, "0.0.0.0", PORT, max_size=2**14, process_request=serve_static,
                                 open_timeout=120, close_timeout=60):   # a 25 MB model over slow Wi-Fi must fit in the handshake
        print(f"Relay on :{PORT}", flush=True)
        await asyncio.Future()

asyncio.run(main())
