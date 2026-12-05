# g2-walkie

Рация для очков Even G2: тап → речь → текст всем в комнате.

Запуск: `cd server && docker compose up -d`, затем `cd app && bun install && bun run dev`, QR: `evenhub qr --url http://<LAN-IP>:5173`.

## Relay (комнаты)

`server/relay.py` (порт 8766, только loopback, клиент ходит через Vite proxy `/relay`). Код комнаты 4–6 символов `A–Z0–9` вводится на телефоне. Тап → запись, второй тап → Whisper → текст уходит в комнату и приходит всем (себе тоже). При каждом входе сервер отдаёт историю комнаты (до 100 сообщений, в памяти). Явный выход (`leave`) последнего участника удаляет комнату сразу; при обрыве связи комната живёт 5 минут. Проверка: `docker exec server-relay-1 sh -c "cd /app && python test_relay.py"`.
