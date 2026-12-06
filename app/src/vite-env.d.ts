/// <reference types="vite/client" />

// Build-time settings (.env.local, see .env.example). All optional.
interface ImportMetaEnv {
  /** Relay used when the server field on the join screen is empty. */
  readonly VITE_RELAY_URL?: string
}
