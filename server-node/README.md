# walkie-relay (Node / Bun)

Relay для локальной сети, своего компьютера или VPS. Правила комнат общие с Cloudflare-версией (`../relay-core`). Работает на Node ≥ 22.18 (запускает `.ts` напрямую) и на Bun, без сборки.

```sh
cd server-node
bun install                      # или npm install: нужен только пакет ws
node src/main.ts                 # или: bun src/main.ts
```

Порт 8766. В приложении на экране входа: поле Server = `192.168.1.5:8766` (адрес компьютера в Wi-Fi). Порт надо разрешить во входящих правилах файрвола. Relay не видит текст сообщений: они шифруются на телефонах.

Переменные окружения (все необязательные):

| Переменная | Значение |
|---|---|
| `PORT`, `HOST` | `8766`, `0.0.0.0` |
| `RELAY_KEY` | ключ доступа; без него relay открыт всем в сети |
| `TRUST_PROXY=1` | брать IP клиента из `X-Forwarded-For` (за nginx/Caddy) |
| `STATIC_DIR` | отдавать собранную страницу (`app/dist`) по HTTP; нужен только для проверки через QR |
| `MAX_ROOM_USERS`, `MAX_FRAME_BYTES`, `MAX_CIPHER`, `MAX_ROOM_MSGS_DAY`, `IP_CONNECTS_10MIN`, `IP_ROOMS_10MIN`, `DAILY_CONNECT_CAP`, `HISTORY`, `SAY_BURST`, `SAY_RATE` | лимиты, значения по умолчанию в `../relay-core/src/protocol.ts` |

Комнаты лежат в памяти: перезапуск relay стирает историю. Для интернета перед relay нужен TLS (Caddy/nginx → `wss://`) или используйте Cloudflare-версию.

Тест (relay надо запустить с `IP_ROOMS_10MIN=1000 IP_CONNECTS_10MIN=1000`): `node ../test/e2e.mjs --url ws://127.0.0.1:8766`.
