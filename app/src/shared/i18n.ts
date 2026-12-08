// Interface language (English / Russian) and the clock format. Both are per-device preferences kept in
// localStorage, with an "auto" choice: the language follows the WebView's, the clock follows the language
// (the phone's own 12/24 h setting cannot be read from a WebView).
import { load, save } from './util'

const EN = {
  // join screen
  speechAria: 'Speech recognition settings',
  settingsAria: 'Settings',
  roomSecret: 'Room secret',
  join: 'Join',
  newRoom: 'New room',
  advanced: 'Advanced',
  logTitle: 'Log',
  logHint: 'The last lines of what the app did, for a bug report. It can contain your messages. Nothing is sent by itself.',
  copy: 'Copy',
  qrAria: 'QR code of the room secret',
  qrTitle: 'Room',
  or: 'or',
  copyCode: 'Copy code',
  showQr: 'Show QR',
  checkExplain: 'must match for everyone in this room',
  leaveRoom: 'Leave room',
  scanQr: 'Scan QR',
  scanAlbum: 'From photo',
  selectAll: 'Select all',
  scanNone: 'No room QR code found in the photo. Take it closer, with the whole code in the frame.',
  copied: 'Copied',
  server: 'Server',
  optional: '(optional)',
  serverPh: 'wss://example.com',
  accessKey: 'Access key',
  keyPh: 'only if the server asks for one',
  hint: 'Messages are encrypted: only people with this secret can read them. Share it only with your group.',
  // settings
  settings: 'Settings',
  language: 'Language',
  clock: 'Time format',
  auto: 'Auto',
  h12: '12 h',
  h24: '24 h',
  hiddenAlert: 'Mark new messages while the text is hidden',
  on: 'On',
  off: 'Off',
  close: 'Close',
  // speech sheet
  speechTitle: 'Speech recognition',
  speechSub: 'Recognition runs on this phone, offline. A model is downloaded once.',
  whisperLang: 'Whisper language',
  addModel: 'Add a model',
  findPh: 'Name or Hugging Face link',
  search: 'Search',
  findNote: 'Models come from Hugging Face (sherpa-onnx format) and need internet.',
  searching: 'Searching…',
  notRepo: 'Not a Hugging Face repo: use owner/name or a huggingface.co link.',
  addedSee: 'Added to the list above.',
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
  secShort: 's',
  chooseChip: 'Choose',
  // first run
  welcomeTitle: 'Which language will you speak?',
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
  'model.whisper-base': 'Any language, more accurate than tiny',
  'model.gigaam-v2-ru': 'Accurate, no punctuation',
  // feed
  you: 'You',
  emptyFeed: 'No messages yet.\nTap the glasses to talk.',
  // status (phone)
  recording: 'Recording…',
  transcribing: 'Transcribing…',
  check: 'check {code}',
  onlyYou: 'only you here',
  leftToday: '{n} messages left today',
  gLeft: '{n} msgs left',
  'g.room limit reached for today': 'room limit reached',
  'g.daily limit for your address': 'your daily limit reached',
  glassesBattery: 'glasses {n}%',
  glassesCharging: 'glasses {n}%, charging',
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
  crypto: 'crypto: {path}',
  cryptoSlow: 'slow',
  // glasses
  noRoom: 'Enter room secret on phone',
  gListening: 'listening… (tap to send)',
  gTranscribing: 'transcribing…',
  gConnecting: 'connecting…',
  tapToTalk: 'tap to talk',
  olderBelow: 'older ▼',
  pickOnPhone: 'choose speech model on phone',
  downloadOnPhone: 'download speech model on phone',
  loadingModel: 'loading speech model…',
  recCancelled: 'recording cancelled',
  recLimit: 'recording stopped: 2 min limit',
  menuLive: 'Latest messages',
  menuCancel: 'Cancel recording',
  menuHide: 'Hide / show text',
  hiddenNew: 'hidden · {n} new',
  hiddenNone: 'hidden',
  recCancelledModel: 'recording cancelled: model changed',
  noAnswer: 'no result, try again',
  nothingHeard: '(nothing heard)',
  tooShort: '(too short, not sent)',
  offlineNotSent: 'offline, not sent',
  notDelivered: 'a message was not delivered: no connection for too long',
  sentLate: 'sent (the recognizer was slow)',
  sayPh: 'Type a message',
  sayBtn: 'Send',
  sayAria: 'Message text',
  pageError: 'Could not create the glasses page',
  // errors and notices
  badServer: 'Invalid server address',
  badKey: 'Access key: up to 64 Latin letters, digits or . _ ~ -',
  noCrypto: 'Could not set up encryption on this device',
  secretShort: 'The secret is too short: at least 12 letters or digits, not counting dashes and spaces',
  cannotRejoin: 'Could not rejoin {code}: {err}',
  retrying: '{err}, retrying…',
  offlineRetrying: 'offline, retrying…',
  downloadModel: 'Download the speech model (tap {chip} at the top)',
  pickModel: 'Choose a speech model (tap {chip} at the top)',
  modelFailed: 'Could not load the speech model: {err} (tap the glasses to retry)',
  sttError: 'Recognition error: {err}',
  deleteFailed: 'Delete failed: {err}',
  downloadFailed: 'Download failed: {err}',
  // server messages
  'srv.room is full': 'room is full',
  'srv.daily limit for your address': 'daily message limit for your address reached',
  'srv.room limit reached for today': "today's message limit of the room reached",
  'srv.slow down': 'slow down',
  'srv.message too long': 'message too long',
  'srv.origin not allowed': 'this page is not allowed to use the server',
  'srv.relay is full for today, try again tomorrow': 'the server is full for today, try again tomorrow',
  'srv.too many connections, wait a few minutes': 'too many connections, wait a few minutes',
  'srv.too many rooms, wait a few minutes': 'too many rooms, wait a few minutes',
  'srv.too many open connections': 'too many open connections from your address',
  'srv.bad room code': 'bad room code',
  'srv.access denied': 'access denied',
  'srv.update the app': 'update the app',
  'srv.invalid server address': 'invalid server address',
  'srv.bad message': 'bad message',
}

export type Key = keyof typeof EN

const RU: Record<Key, string> = {
  speechAria: 'Настройки распознавания речи',
  settingsAria: 'Настройки',
  roomSecret: 'Пароль комнаты',
  join: 'Войти',
  newRoom: 'Новая комната',
  advanced: 'Дополнительно',
  logTitle: 'Журнал',
  logHint:
    'Последние строки работы приложения, для сообщения об ошибке. В нём могут быть твои сообщения. Само ничего не отправляется.',
  copy: 'Скопировать',
  qrAria: 'QR-код пароля комнаты',
  qrTitle: 'Комната',
  or: 'или',
  copyCode: 'Скопировать код',
  showQr: 'Показать QR',
  checkExplain: 'должен совпадать у всех в комнате',
  leaveRoom: 'Выйти из комнаты',
  scanQr: 'Сканировать QR',
  scanAlbum: 'Из фото',
  selectAll: 'Выделить всё',
  scanNone: 'На фото не найден QR-код комнаты. Снимите ближе, чтобы код был в кадре целиком.',
  copied: 'Скопировано',
  server: 'Сервер',
  optional: '(необязательно)',
  serverPh: 'wss://example.com',
  accessKey: 'Ключ доступа',
  keyPh: 'только если его требует сервер',
  hint: 'Сообщения зашифрованы: их прочитает только тот, кто знает пароль комнаты. Не сообщайте его посторонним.',
  settings: 'Настройки',
  language: 'Язык',
  clock: 'Формат времени',
  auto: 'Авто',
  h12: '12 ч',
  h24: '24 ч',
  hiddenAlert: 'Помечать новые сообщения, пока текст скрыт',
  on: 'Вкл',
  off: 'Выкл',
  close: 'Закрыть',
  speechTitle: 'Распознавание речи',
  speechSub: 'Речь распознаётся прямо на телефоне, без интернета. Модель нужно скачать один раз.',
  whisperLang: 'Язык Whisper',
  addModel: 'Добавить модель',
  findPh: 'Название или ссылка',
  search: 'Найти',
  findNote: 'Модели скачиваются с Hugging Face (формат sherpa-onnx), нужен интернет.',
  searching: 'Поиск…',
  notRepo: 'Это не репозиторий Hugging Face: нужен вид owner/name или ссылка на huggingface.co.',
  addedSee: 'Модель добавлена в список выше.',
  nothingFound: 'Ничего не найдено.',
  added: 'Добавлена',
  add: 'Добавить',
  download: 'Скачать',
  cancel: 'Отмена',
  inUse: 'Используется',
  ready: 'Готова',
  deleteQ: 'Удалить?',
  deleteLabel: 'Удалить {title}',
  lotsRam: 'нужно много ОЗУ',
  mb: 'МБ',
  downloading: 'Скачано {a} из {b} {mb}',
  manyLangs: 'Многоязычные',
  secShort: 'с',
  chooseChip: 'Выбрать',
  welcomeTitle: 'На каком языке вы будете говорить?',
  welcomeRu: 'Русский',
  welcomeEn: 'English',
  welcomeOther: 'Другие языки',
  welcomeBest: 'лучшее качество',
  welcomeFast: 'быстрая',
  welcomeAlso: 'Остальные модели — в списке ниже.',
  'model.ru-small': 'Быстрая, без знаков препинания',
  'model.vosk-ru': 'Компактная и точная, без знаков препинания',
  'model.gigaam-v4': 'Лучшая: знаки препинания, числа цифрами, английские слова латиницей',
  'model.en-small': 'Быстрая, без знаков препинания',
  'model.whisper-tiny': 'Любой язык, знаки препинания, русский распознаёт слабо',
  'model.whisper-base': 'Любой язык, точнее Whisper tiny',
  'model.gigaam-v2-ru': 'Точная, без знаков препинания',
  you: 'Вы',
  emptyFeed: 'Сообщений пока нет.\nКоснитесь очков и говорите.',
  recording: 'Запись…',
  transcribing: 'Распознавание…',
  check: 'код {code}',
  onlyYou: 'в комнате только вы',
  leftToday: 'на сегодня осталось {n} сообщений',
  gLeft: 'осталось {n}',
  'g.room limit reached for today': 'лимит комнаты исчерпан',
  'g.daily limit for your address': 'ваш дневной лимит исчерпан',
  glassesBattery: 'очки {n}%',
  glassesCharging: 'очки {n}%, заряжаются',
  connecting: 'Подключение…',
  reconnecting: 'Переподключение…',
  crypto: 'шифрование: {path}',
  cryptoSlow: 'медленное',
  noRoom: 'Введите пароль комнаты на телефоне',
  gListening: 'запись… (тап — отправить)',
  gTranscribing: 'распознавание…',
  gConnecting: 'подключение…',
  tapToTalk: 'тап — говорить',
  olderBelow: 'старые ▼',
  pickOnPhone: 'выберите модель на телефоне',
  downloadOnPhone: 'скачайте модель на телефоне',
  loadingModel: 'загрузка модели…',
  recCancelled: 'запись отменена',
  recLimit: 'запись остановлена: лимит 2 мин',
  menuLive: 'Новые сообщения',
  menuCancel: 'Отменить запись',
  menuHide: 'Скрыть / показать текст',
  hiddenNew: 'скрыто · новых: {n}',
  hiddenNone: 'скрыто',
  recCancelledModel: 'запись отменена: сменилась модель',
  noAnswer: 'не распознано, повторите',
  nothingHeard: '(ничего не слышно)',
  tooShort: '(слишком коротко, не отправлено)',
  offlineNotSent: 'нет связи, не отправлено',
  notDelivered: 'сообщение не доставлено: слишком долго не было связи',
  sentLate: 'отправлено (распознавание шло долго)',
  sayPh: 'Написать сообщение',
  sayBtn: 'Отправить',
  sayAria: 'Текст сообщения',
  pageError: 'Не удалось создать страницу на очках',
  badServer: 'Неверный адрес сервера',
  badKey: 'Ключ доступа: до 64 латинских букв, цифр и символов . _ ~ -',
  noCrypto: 'Не удалось настроить шифрование на этом устройстве',
  secretShort: 'Секрет слишком короткий: не меньше 12 букв или цифр, без учёта дефисов и пробелов',
  cannotRejoin: 'Не удалось вернуться в комнату {code}: {err}',
  retrying: '{err}, переподключение…',
  offlineRetrying: 'нет связи, переподключение…',
  downloadModel: 'Скачайте модель распознавания (кнопка «{chip}» вверху)',
  pickModel: 'Выберите модель распознавания (кнопка «{chip}» вверху)',
  modelFailed: 'Не удалось загрузить модель: {err} (коснитесь очков, чтобы повторить)',
  sttError: 'Ошибка распознавания: {err}',
  deleteFailed: 'Не удалось удалить: {err}',
  downloadFailed: 'Не удалось скачать: {err}',
  'srv.room is full': 'комната заполнена',
  'srv.daily limit for your address': 'исчерпан дневной лимит сообщений с вашего адреса',
  'srv.room limit reached for today': 'исчерпан дневной лимит сообщений комнаты',
  'srv.slow down': 'слишком часто, помедленнее',
  'srv.message too long': 'сообщение слишком длинное',
  'srv.origin not allowed': 'этой странице нельзя пользоваться сервером',
  'srv.relay is full for today, try again tomorrow': 'сервер на сегодня заполнен, попробуйте завтра',
  'srv.too many connections, wait a few minutes': 'слишком много подключений, подождите несколько минут',
  'srv.too many rooms, wait a few minutes': 'слишком много комнат, подождите несколько минут',
  'srv.too many open connections': 'слишком много открытых подключений с вашего адреса',
  'srv.bad room code': 'неверный код комнаты',
  'srv.access denied': 'доступ запрещён',
  'srv.update the app': 'обновите приложение',
  'srv.invalid server address': 'неверный адрес сервера',
  'srv.bad message': 'некорректное сообщение',
}

export type Lang = 'en' | 'ru'
export type LangPref = 'auto' | Lang
export type ClockPref = 'auto' | '12' | '24'

let langPref: LangPref = (['en', 'ru'] as const).find(l => l === load('uiLang')) ?? 'auto'
let clockPref: ClockPref = (['12', '24'] as const).find(c => c === load('clock')) ?? 'auto'
const listeners = new Set<() => void>()

export const getLangPref = () => langPref
export const getClockPref = () => clockPref
/** The language in use: the choice, or the WebView's when the choice is "auto". */
export const lang = (): Lang =>
  langPref !== 'auto' ? langPref : (globalThis.navigator?.language ?? 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en'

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

/** The server messages that have a translation (`srv.<message>` keys). */
export const serverMessages = (): string[] =>
  Object.keys(EN)
    .filter(k => k.startsWith('srv.'))
    .map(k => k.slice(4))

/** A message from the server or the link ("room is full"): translated when known, else as it came. */
export function tr(message: string): string {
  const key = `srv.${message}` as Key
  return key in EN ? t(key) : message
}

const clockFormats = new Map<string, Intl.DateTimeFormat>() // building a formatter is slow: one per locale and cycle

/**
 * hh:mm for a unix time in seconds. Auto: the clock the WebView's own locale uses when the interface language
 * is that locale's language (en-GB shows 24 h, en-US 12 h); otherwise the usual one for the language.
 */
export function clockText(ts: number): string {
  const nav = globalThis.navigator?.language ?? ''
  const locale = nav.toLowerCase().startsWith(lang()) ? nav : lang() === 'ru' ? 'ru-RU' : 'en-US'
  // hourCycle, not hour12: false, which prints midnight as "24:05" in some engines
  const hourCycle = clockPref === 'auto' ? undefined : clockPref === '12' ? 'h12' : 'h23'
  const key = `${locale}|${hourCycle}`
  let fmt = clockFormats.get(key)
  if (!fmt) clockFormats.set(key, (fmt = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle })))
  return fmt.format(ts * 1000)
}
