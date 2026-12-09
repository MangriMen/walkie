// The phone screen. main.ts mounts it (mountUi) and hands what that returns to the parts that draw on it: the join
// form and the typed message to the room, the feed to the messages, the speech models to speechSettings; the app's
// intents are connected last (ui.connect).
export { type Intents, type Ui, mountUi } from './App'
export type { FeedMsg } from './screens/Feed'
