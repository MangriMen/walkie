/// <reference types="vite/client" />

// Build-time settings (.env.local, see .env.example). All optional.
interface ImportMetaEnv {
  /** Whisper server, used when VITE_STT_LOCAL=0. */
  readonly VITE_STT_URL?: string
  readonly VITE_STT_LANG?: string
  /** '0' = send audio to the Whisper server instead of recognizing on the phone. */
  readonly VITE_STT_LOCAL?: string
  /** Relay used when the server field on the join screen is empty. */
  readonly VITE_RELAY_URL?: string
}
