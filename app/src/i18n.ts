// Interface language (English / Russian) and the clock format. Both are per-device preferences kept in
// localStorage, with an "auto" choice: the language follows the WebView's, the clock follows the language
// (the phone's own 12/24 h setting cannot be read from a WebView).

const EN = {
  // join screen
  speechAria: 'Speech recognition settings',
  settingsAria: 'Settings',
  leave: 'Leave',
  roomSecret: 'Room secret',
  join: 'Join',
  newRoom: 'Create a new room',
  server: 'Server',
  optional: '(optional)',
  serverPh: 'this host · 192.168.1.5:8766 · wss://example.com',
  accessKey: 'Access key',
  keyPh: 'only if the server asks for one',
  hint: 'Messages are encrypted: only people with this secret can read them. Share it only with your group.',
  footer: 'Tap the glasses to record, tap again to send · swipe to scroll · double-tap to exit',
  // settings
  settings: 'Settings',
  language: 'Language',
  clock: 'Clock',
  auto: 'Auto',
  h12: '12 h',
  h24: '24 h',
  scroll: 'Glasses scrolling',
  scrollLines: 'Long history',
  scrollSmooth: 'Smooth (experimental)',
  done: 'Done',
  // speech sheet
  speechTitle: 'Speech recognition',
  speechSub: 'Recognition runs on this phone, offline. A model is downloaded once.',
  whisperLang: 'Whisper language',
  addModel: 'Add a model',
  findPh: 'Search, or paste a Hugging Face link',
  search: 'Search',
  findNote: 'Models come from Hugging Face (sherpa-onnx format) and need internet.',
  searching: 'Searching…',
  notRepo: 'Not a Hugging Face repo: use owner/name or a huggingface.co link.',
  addedSee: 'Added: see the list above.',
  nothingFound: 'Nothing found.',
  added: 'Added',
  add: 'Add',
  download: 'Download',
  cancel: 'Cancel',
  inUse: 'In use',
  ready: 'Ready',
  deleteQ: 'Delete?',
  deleteLabel: 'Delete {title}',
  lotsRam: 'uses lots of RAM',
  mb: 'MB',
  downloading: 'Downloading {a} of {b} {mb}',
  manyLangs: 'Many languages',
  chooseChip: 'Choose',
  // first run
  welcomeTitle: 'Choose speech recognition',
  welcomeSub: 'Pick the language you will speak. The model is downloaded once and works offline.',
  welcomeRu: 'Русский',
  welcomeEn: 'English',
  welcomeOther: 'Other languages',
  welcomeBest: 'best quality',
  welcomeFast: 'fast',
  welcomeAlso: 'More models below.',
  // model notes (built-ins)
  'model.ru-small': 'Fast, no punctuation',
  'model.vosk-ru': 'Accurate for its size, no punctuation',
  'model.gigaam-v4': 'Best: punctuation, numbers in digits, English words in Latin',
  'model.en-small': 'Fast, no punctuation',
  'model.whisper-tiny': 'Any language, punctuation, rough on Russian',
  'model.whisper-base': 'Any language, better',
  'model.gigaam-v2-ru': 'Accurate, no punctuation',
  // feed
  you: 'You',
  emptyFeed: 'No messages yet.\nTap the glasses to talk.',
  // status (phone)
  recording: 'Recording…',
  transcribing: 'Transcribing…',
  connected: 'Connected · check {code}',
  onlyYou: ' · only you here',
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
  crypto: 'crypto: {path}',
  cryptoFast: 'fast',
  cryptoSlow: 'slow',
  // glasses
  noRoom: 'Enter room secret on phone',
  gListening: 'listening… (tap to send)',
  gTranscribing: 'transcribing…',
  gConnecting: 'connecting…',
  tapToTalk: 'tap to talk',
  pickOnPhone: 'choose speech model on phone',
  downloadOnPhone: 'download speech model on phone',
  loadingModel: 'loading speech model…',
  recCancelled: 'recording cancelled',
  recCancelledModel: 'recording cancelled: model changed',
  noAnswer: 'no answer, try again',
  nothingHeard: '(nothing heard)',
  tooShort: '(too short, not sent)',
  offlineNotSent: 'offline, not sent',
  // errors and notices
  badServer: 'Invalid server address',
  badKey: 'Access key: up to 64 letters, digits or . _ ~ -',
  noCrypto: 'Could not set up encryption on this device',
  cannotRejoin: 'Could not rejoin {code}: {err}',
  retrying: '{err}, retrying…',
  offlineRetrying: 'offline, retrying…',
  downloadModel: 'Download the speech model (tap {chip} at the top)',
  pickModel: 'Choose a speech model (tap {chip} at the top)',
  modelFailed: 'Speech model failed: {err} (tap to retry)',
  sttError: 'STT error: {err}',
  deleteFailed: 'Delete failed: {err}',
  downloadFailed: 'Download failed: {err}',
  // server messages
  'srv.room is full': 'room is full',
  'srv.server busy': 'server busy',
  'srv.bad room code': 'bad room code',
  'srv.access denied': 'access denied',
  'srv.update the app': 'update the app',
  'srv.invalid server address': 'invalid server address',
  'srv.bad message': 'bad message',
  'srv.message too long': 'message too long',
}

export type Key = keyof typeof EN

const RU: Record<Key, string> = {
  speechAria: 'Настройки распознавания речи',
  settingsAria: 'Настройки',
  leave: 'Выйти',
  roomSecret: 'Секрет комнаты',
  join: 'Войти',
  newRoom: 'Создать новую комнату',
  server: 'Сервер',
  optional: '(необязательно)',
  serverPh: 'этот хост · 192.168.1.5:8766 · wss://example.com',
  accessKey: 'Ключ доступа',
  keyPh: 'только если сервер просит',
  hint: 'Сообщения зашифрованы: прочитать их могут только те, у кого есть этот секрет. Делитесь им только со своей группой.',
  footer: 'Тап по очкам: запись, ещё тап: отправка · свайп: прокрутка · двойной тап: выход',
  settings: 'Настройки',
  language: 'Язык',
  clock: 'Часы',
  auto: 'Авто',
  h12: '12 ч',
  h24: '24 ч',
  scroll: 'Прокрутка на очках',
  scrollLines: 'Длинная история',
  scrollSmooth: 'Плавная (эксперимент)',
  done: 'Готово',
  speechTitle: 'Распознавание речи',
  speechSub: 'Распознавание идёт на этом телефоне, без интернета. Модель скачивается один раз.',
  whisperLang: 'Язык Whisper',
  addModel: 'Добавить модель',
  findPh: 'Поиск или ссылка на Hugging Face',
  search: 'Найти',
  findNote: 'Модели берутся с Hugging Face (формат sherpa-onnx), нужен интернет.',
  searching: 'Ищу…',
  notRepo: 'Это не репозиторий Hugging Face: нужен вид owner/name или ссылка на huggingface.co.',
  addedSee: 'Добавлено: см. список выше.',
  nothingFound: 'Ничего не найдено.',
  added: 'Добавлена',
  add: 'Добавить',
  download: 'Скачать',
  cancel: 'Отмена',
  inUse: 'Используется',
  ready: 'Готова',
  deleteQ: 'Удалить?',
  deleteLabel: 'Удалить {title}',
  lotsRam: 'много памяти',
  mb: 'МБ',
  downloading: 'Скачано {a} из {b} {mb}',
  manyLangs: 'Много языков',
  chooseChip: 'Выбрать',
  welcomeTitle: 'Выберите распознавание речи',
  welcomeSub: 'Выберите язык, на котором будете говорить. Модель скачивается один раз и работает без интернета.',
  welcomeRu: 'Русский',
  welcomeEn: 'English',
  welcomeOther: 'Другие языки',
  welcomeBest: 'лучшее качество',
  welcomeFast: 'быстрая',
  welcomeAlso: 'Другие модели ниже.',
  'model.ru-small': 'Быстрая, без знаков препинания',
  'model.vosk-ru': 'Точная для своего размера, без знаков препинания',
  'model.gigaam-v4': 'Лучшая: знаки препинания, числа цифрами, английские слова латиницей',
  'model.en-small': 'Быстрая, без знаков препинания',
  'model.whisper-tiny': 'Любой язык, знаки препинания, на русском слабая',
  'model.whisper-base': 'Любой язык, лучше',
  'model.gigaam-v2-ru': 'Точная, без знаков препинания',
  you: 'Вы',
  emptyFeed: 'Сообщений пока нет.\nТапните по очкам и говорите.',
  recording: 'Запись…',
  transcribing: 'Распознаю…',
  connected: 'Подключено · код {code}',
  onlyYou: ' · вы здесь одни',
  connecting: 'Подключаюсь…',
  reconnecting: 'Переподключаюсь…',
  crypto: 'шифрование: {path}',
  cryptoFast: 'быстрое',
  cryptoSlow: 'медленное',
  noRoom: 'Введите секрет комнаты на телефоне',
  gListening: 'слушаю… (тап: отправить)',
  gTranscribing: 'распознаю…',
  gConnecting: 'подключаюсь…',
  tapToTalk: 'тап: говорить',
  pickOnPhone: 'выберите модель речи на телефоне',
  downloadOnPhone: 'скачайте модель речи на телефоне',
  loadingModel: 'загружаю модель речи…',
  recCancelled: 'запись отменена',
  recCancelledModel: 'запись отменена: сменилась модель',
  noAnswer: 'нет ответа, повторите',
  nothingHeard: '(ничего не слышно)',
  tooShort: '(слишком коротко, не отправлено)',
  offlineNotSent: 'нет связи, не отправлено',
  badServer: 'Неверный адрес сервера',
  badKey: 'Ключ доступа: до 64 букв, цифр или . _ ~ -',
  noCrypto: 'Не удалось настроить шифрование на этом устройстве',
  cannotRejoin: 'Не удалось вернуться в {code}: {err}',
  retrying: '{err}, повторяю…',
  offlineRetrying: 'нет связи, повторяю…',
  downloadModel: 'Скачайте модель речи (кнопка {chip} вверху)',
  pickModel: 'Выберите модель речи (кнопка {chip} вверху)',
  modelFailed: 'Модель речи не загрузилась: {err} (тап: повторить)',
  sttError: 'Ошибка распознавания: {err}',
  deleteFailed: 'Не удалось удалить: {err}',
  downloadFailed: 'Не удалось скачать: {err}',
  'srv.room is full': 'комната заполнена',
  'srv.server busy': 'сервер занят',
  'srv.bad room code': 'неверный код комнаты',
  'srv.access denied': 'доступ закрыт',
  'srv.update the app': 'обновите приложение',
  'srv.invalid server address': 'неверный адрес сервера',
  'srv.bad message': 'неверное сообщение',
  'srv.message too long': 'сообщение слишком длинное',
}

export type Lang = 'en' | 'ru'
export type LangPref = 'auto' | Lang
export type ClockPref = 'auto' | '12' | '24'
/** lines: our own window over the whole feed, stepped by lines; smooth: the firmware scrolls (about 2000 characters). */
export type ScrollPref = 'lines' | 'smooth'

const load = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const save = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {}
}

let langPref: LangPref = (['en', 'ru'] as const).find(l => l === load('uiLang')) ?? 'auto'
let clockPref: ClockPref = (['12', '24'] as const).find(c => c === load('clock')) ?? 'auto'
let scrollPref: ScrollPref = load('scroll') === 'smooth' ? 'smooth' : 'lines'
const listeners = new Set<() => void>()

export const getLangPref = () => langPref
export const getClockPref = () => clockPref
export const getScrollPref = () => scrollPref
export function setScrollPref(p: ScrollPref) {
  scrollPref = p
  save('scroll', p)
  listeners.forEach(f => f())
}
/** The language in use: the choice, or the WebView's when the choice is "auto". */
export const lang = (): Lang => (langPref !== 'auto' ? langPref : (globalThis.navigator?.language ?? 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en')

export function setLangPref(p: LangPref) {
  langPref = p
  save('uiLang', p)
  listeners.forEach(f => f())
}
export function setClockPref(p: ClockPref) {
  clockPref = p
  save('clock', p)
  listeners.forEach(f => f())
}
/** Called after the language or the clock format changed, to redraw what was already drawn. */
export const onI18n = (f: () => void) => void listeners.add(f)

/** Text for `key` in the current language; {name} placeholders are filled from `vars`. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  const s = (lang() === 'ru' ? RU : EN)[key]
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : s
}

export const hasKey = (key: string) => key in EN

/** A message from the server or the link ("room is full"): translated when known, else as it came. */
export function tr(message: string): string {
  const key = `srv.${message}` as Key
  return key in EN ? t(key) : message
}

/**
 * hh:mm for a unix time in seconds. Auto: the clock the WebView's own locale uses when the interface language
 * is that locale's language (en-GB shows 24 h, en-US 12 h); otherwise the usual one for the language.
 */
export function clockText(ts: number): string {
  const nav = globalThis.navigator?.language ?? ''
  const locale = nav.toLowerCase().startsWith(lang()) ? nav : lang() === 'ru' ? 'ru-RU' : 'en-US'
  // hourCycle, not hour12: false, which prints midnight as "24:05" in some engines
  const hourCycle = clockPref === 'auto' ? undefined : clockPref === '12' ? 'h12' : 'h23'
  return new Date(ts * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle })
}
