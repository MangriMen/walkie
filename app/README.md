# g2-walkie: приложение

Приложение для Even G2 (Vite + TypeScript, SDK 0.0.16, пакеты через bun). Как запускать, собирать `.ehpk` и поднимать relay: [README в корне](../README.md).

```sh
bun install
bun run dev      # Vite на :5173; /relay проксируется в локальный relay на :8766 (server-node)
bun run build    # tsc --noEmit + vite build в dist/
```

Нужны файлы wasm (`src/asr/sherpa/asr.js|wasm`, не в git): см. [wasm/README.md](../wasm/README.md).

Тесты (из `app/`): `bun test/crypto.test.ts`, `bun test/relay.test.ts` (поднимает server-node сам).

## Файлы

| Файл | Что делает |
|---|---|
| `src/main.ts` | Точка входа: связывает очки, распознавание, relay и экран телефона; события очков (тап, двойной тап = выход, фон/передний план). |
| `src/ptt.ts` | Рация: тап начинает запись, второй тап отдаёт звук распознаванию, текст уходит в комнату. |
| `src/glasses.ts` | Экран очков: одна текстовая область, очередь вызовов bridge, отрисовка с задержкой 120 мс. |
| `src/relay.ts` | Клиент relay: вход в комнату, переподключение, догрузка пропущенного, ключ доступа, шифрование/расшифровка сообщений. |
| `src/crypto.ts` | Секрет комнаты → id комнаты и ключи (PBKDF2 + HKDF), AES-GCM для сообщений. |
| `src/ui.ts` | Экран телефона: вход в комнату (код, Server, Access key), лента, настройки распознавания. |
| `src/speechSettings.ts` | Выбор, скачивание и удаление моделей распознавания. |
| `src/asr/` | Распознавание на телефоне: `modelStore.ts` (каталог, Hugging Face, IndexedDB), `worker.ts` (sherpa-onnx в Web Worker), `localStt.ts`; `stt.ts` — запасной клиент Whisper-сервера. |
| `app.json` | Манифест: права `network` (whitelist relay и Hugging Face) и `g2-microphone`. |
| `.env.example` | Пример `.env.local`: `VITE_RELAY_URL` (relay по умолчанию), `VITE_STT_URL` / `VITE_STT_LANG` для Whisper-сервера (включается `VITE_STT_LOCAL=0`). |
| `store/` | Иконка и описание для Even Hub. |
