// The phone screen. main.ts mounts it (mountUi) and connects the app's intents to it once they exist; app/messages.ts
// and app/speechSettings.ts push the feed and the speech models in through the channels.
export { type Intents, type Ui, mountUi } from './App'
export { setFeed, setProgress, setSpeech, setSpeechHandler } from './channels'
