// Push-to-talk client for the Whisper server (server/server.py).
//
// Mic format from the G2: PCM s16le @ 16 kHz, mono. Protocol:
//   -> {"type":"start","lang":"ru"}, binary PCM frames, {"type":"end"}
//   <- {"type":"result","text":"..."} or {"type":"error","message":"..."}

export interface SttClient {
  /** Start a new utterance (opens the socket if needed). */
  begin(): void
  sendPcm(chunk: Uint8Array): void
  /** Finish the utterance; the transcript arrives via onSnapshot. */
  end(): void
  /** Abandon the utterance: its result, if one still arrives, is dropped. */
  cancel(): void
  close(): void
}

export function startSttStream(
  url: string,
  lang: string,
  onText: (text: string) => void,
  onError?: (err: unknown) => void,
): SttClient {
  let ws: WebSocket | null = null
  let pending: string[] = [] // control messages queued until the socket opens
  let drop = 0 // results still to arrive for cancelled utterances

  function connect(): WebSocket {
    const sock = new WebSocket(url)
    sock.binaryType = 'arraybuffer'
    sock.onopen = () => {
      for (const m of pending) sock.send(m)
      pending = []
    }
    sock.onmessage = e => {
      const msg = JSON.parse(e.data as string)
      if (msg.type !== 'result' && msg.type !== 'error') return
      if (drop > 0) return void drop--
      if (msg.type === 'result') onText(msg.text)
      else onError?.(new Error(msg.message))
    }
    sock.onerror = () => onError?.(new Error(`Cannot reach STT server ${url}`))
    sock.onclose = () => {
      if (ws === sock) ws = null
    }
    return sock
  }

  function sendControl(obj: object) {
    const text = JSON.stringify(obj)
    if (ws?.readyState === WebSocket.OPEN) ws.send(text)
    else pending.push(text)
  }

  ws = connect() // pre-connect so the first utterance loses no audio

  return {
    begin() {
      pending = []
      if (!ws) ws = connect()
      sendControl({ type: 'start', lang })
    },
    sendPcm(chunk) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(chunk)
    },
    end() {
      sendControl({ type: 'end' })
    },
    cancel() {
      drop++
      sendControl({ type: 'end' }) // the server answers every utterance
    },
    close() {
      ws?.close()
      ws = null
    },
  }
}
