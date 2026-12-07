# g2-walkie: приложение

Приложение для Even G2 (Vite + TypeScript, SDK 0.0.16, пакеты через bun). Как запускать, собирать `.ehpk` и поднимать relay: [README в корне](../README.md).

```sh
bun install
bun run dev      # Vite на :5173; /relay проксируется в локальный relay на :8766 (server-node)
bun run build    # tsc --noEmit + vite build в dist/
```

Нужны файлы wasm (`src/asr/sherpa/asr.js|wasm`, не в git): см. [wasm/README.md](../wasm/README.md).

Проверки (из `app/`): `bun run check` = tsc + oxlint + oxfmt --check + тесты. Отдельно: `bun run lint`, `bun run fmt` (форматирует), `bun run test` (все `test/*.test.ts`; `relay.test.ts` поднимает server-node сам).

## Структура `src/`

Зависимости идут сверху вниз: `main` -> `app` -> всё остальное. Модули ниже `app/` друг о друге почти не знают, связывает их `app/`.

| Папка / файл | Что делает |
|---|---|
| `main.ts` | Точка входа: создаёт части и соединяет их. Логики нет. |
| `app/` | Склейка: `state.ts` (что известно сейчас), `status.ts` (заголовок очков и строка статуса телефона из состояния), `messages.ts` (последние 100 сообщений), `room.ts` (вход в комнату, relay, хранилище bridge), `recognizer.ts` (запуск и перезапуск модели речи), `glassesInput.ts` (тап, меню, фон/передний план). |
| `glasses/` | Очки: `page.ts` (два контейнера и меню), `queue.ts` (очередь вызовов bridge), `display.ts` (страницы ленты, перелистывание на краях), `rows.ts` (перенос строк по пикселям, очистка чужого текста), `events.ts` (разбор событий очков). |
| `room/` | Сеть: `relay.ts` (клиент relay, переподключение, разбиение длинного текста), `crypto.ts` (секрет комнаты -> id и ключи, AES-GCM). |
| `speech/` | Рация и настройки: `ptt.ts` (запись по тапу, лимит 2 минуты), `settings.ts` (выбор, скачивание, удаление моделей), `label.ts` (подпись языка модели). |
| `asr/` | Движок распознавания: `modelStore.ts` (каталог, Hugging Face, IndexedDB), `worker.ts` (sherpa-onnx в Web Worker), `localStt.ts`; `stt.ts` - запасной клиент Whisper-сервера. |
| `ui/` | Экран телефона: `index.ts` (шапка, вход, ввод текста, настройки), `models.ts` (лист выбора моделей), `feed.ts` (лента), `styles.ts`, `dom.ts`. Снаружи импортируется только `ui`. |
| `shared/` | `i18n.ts` (en/ru), `util.ts`. |

Корень `app/`:

| Файл | Что делает |
|---|---|
| `app.json` | Манифест: права `network` (whitelist relay и Hugging Face) и `g2-microphone`. |
| `.env.example` | Пример `.env.local`: `VITE_RELAY_URL` (relay по умолчанию), `VITE_STT_URL` / `VITE_STT_LANG` для Whisper-сервера (включается `VITE_STT_LOCAL=0`). |
| `store/` | Иконка и описание для Even Hub. |
