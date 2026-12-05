# g2-walkie

Рация для очков Even G2: тап → речь → текст всем в комнате. Распознавание идёт на телефоне (sherpa-onnx в wasm), на сервере нужен только relay.

## Как это устроено

- `app/` — приложение (Vite + TS, SDK 0.0.16, bun). `app/src/asr/` — распознавание: `worker.ts` (wasm в Web Worker), `modelStore.ts` (каталог моделей, поиск на Hugging Face, хранение в IndexedDB), `localStt.ts`.
- `server/relay.py` — relay: комнаты, история, WebSocket; в LAN-режиме ещё отдаёт собранную страницу. `server/` также содержит Whisper (Docker) как запасной вариант распознавания (`VITE_STT_LOCAL=0`).
- `wasm/` — сборка sherpa-onnx (см. `wasm/README.md`). `asr.js`/`asr.wasm` в git не лежат.

## Комнаты и relay

Код комнаты — ровно 8 символов `A–Z0–9`; кнопка «Create a new room» генерирует случайный (~40 бит). Тап → запись, второй тап → текст уходит в комнату и приходит всем (себе тоже). При входе сервер отдаёт историю (до 100 сообщений, в памяти). Явный выход последнего участника удаляет комнату сразу; при обрыве связи комната живёт 5 минут. Лимит: 5 сообщений залпом, затем 2 в секунду.

Адрес relay: поле «Server» на экране входа (`192.168.1.5:8766`, `relay.example.com` → `wss://`, или полный `ws(s)://`). Пусто = тот хост, откуда открыта страница. В установленном `.ehpk` задайте по умолчанию `VITE_RELAY_URL` при сборке.

Тест relay: `docker exec server-relay-1 sh -c "cd /app && python test_relay.py"`.

## Модели распознавания

Настройки: чип с языком в шапке. Модели скачиваются на телефон с Hugging Face при первом выборе и лежат в IndexedDB (после перезапуска Even остаются). Готовые: Zipformer ru/en (по ~28 МБ), Whisper tiny/base (многоязычные, с пунктуацией; язык можно подсказать), GigaAM v2 (лучший русский, 237 МБ). Остальное — поиск по Hugging Face или ссылка на репозиторий формата sherpa-onnx; тип модели определяется по именам файлов. Модели больше ~150 МБ занимают много памяти телефона.

## Запуск для разработки

```sh
cd server && docker compose up -d           # relay (и Whisper)
cd app && bun install && bun run dev         # + файлы wasm, см. wasm/README.md
bunx evenhub qr --url http://<LAN-IP>:5173
```

## Режим «Wi-Fi без интернета» (LAN)

Один хост отдаёт страницу и relay с порта 8766. Модели нужно скачать заранее (интернет нужен один раз).

```sh
cd app && bun run build
cd ../server && docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d relay
bunx evenhub qr --url http://<IP-хоста>:8766
```

Телефоны в одной Wi-Fi, мобильные данные лучше выключить (Android может слать запросы в `192.168.*` мимо Wi-Fi). Порт 8766 надо разрешить во входящих правилах файрвола.

## Установка из Even Hub (.ehpk)

```sh
cd app
VITE_RELAY_URL=ws://<IP>:8766 bunx vite build --base ./ --outDir dist-ehpk
bunx evenhub pack app.json dist-ehpk -o walkie.ehpk --sdk-ver 0.0.16
bunx evenhub upload walkie.ehpk -m "что изменилось"   # версию в app.json поднять заранее
```

Сборка остаётся приватной, пока не добавлены тестеры (`evenhub testers add`, `evenhub promote <версия> --to beta`). Публиковать в публичный канал отсюда нельзя, только через ревью в портале. Иконка и описание: `app/store/` (`evenhub update --icon … --description-file …`).
Whitelist в `app.json`: relay и `huggingface.co` + CDN `us.aws.cdn.hf.co`; в режиме разработчика whitelist не мешает подключаться к другим адресам (проверено), для бета-канала это нужно перепроверить.
