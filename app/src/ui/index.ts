// The phone screen. main.ts mounts it (mountUi) and hands what that returns to the parts that draw on it: the join
// form and the typed message to app/room.ts, the feed to app/messages.ts, the speech models to app/speechSettings.ts;
// the app's intents are connected last (ui.connect).
export { type Intents, type Ui, mountUi } from './App'
export type { FeedMsg } from './screens/Feed'
export type { PhotoScan } from './screens/Join'
export type { SpeechActions, SpeechRow, SpeechView } from './speech'
