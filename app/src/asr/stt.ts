// Push-to-talk client for the local Whisper server (experiments/whisper-server).
//
// Mic format from the G2: PCM s16le @ 16 kHz, mono. Protocol:
//   -> {"type":"start","lang":"ru"}, binary PCM frames, {"type":"end"}
//   <- {"type":"result","text":"..."} or {"type":"error","message":"..."}

export interface SttSnapshot {
  finalText: string
  interimText: string
  finished: boolean
}

export interface SttClient {
  /** Start a new utterance (opens the socket if needed). */
  begin(): void
  sendPcm(chunk: Uint8Array): void
  /** Finish the utterance; the transcript arrives via onSnapshot. */
  end(): void
  close(): void
}

export function startSttStream(
  url: string,
  lang: string,
  onSnapshot: (snap: SttSnapshot) => void,
  onError?: (err: unknown) => void,
): SttClient {
  let ws: WebSocket | null = null
  let pending: string[] = [] // control messages queued until the socket opens

  function connect(): WebSocket {
    const sock = new WebSocket(url)
    sock.binaryType = 'arraybuffer'
    sock.onopen = () => {
      for (const m of pending) sock.send(m)
      pending = []
    }
    sock.onmessage = e => {
      const msg = JSON.parse(e.data as string)
      if (msg.type === 'result') onSnapshot({ finalText: msg.text, interimText: '', finished: true })
      else if (msg.type === 'error') onError?.(new Error(msg.message))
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
    close() {
      ws?.close()
      ws = null
    },
  }
}
