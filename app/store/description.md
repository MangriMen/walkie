Walkie turns your G2 glasses into a push-to-talk radio for text: tap, speak, tap again, and your words appear on the glasses and phones of everyone in your room.

Quick Start
1. Run your own relay server (open source, see the project repository: Node/Bun on your computer or host, or free Cloudflare Workers).
2. Enter its address in the Server field on the join screen.
3. Tap Create a new room, or type a secret your group already uses, and share the secret only with your group.
4. Pick a speech model (mic chip at the top) and download it once.
5. Tap the glasses to record, tap again to send. Double-tap to exit.

Core Features
- Speech recognition runs on your phone, offline, with sherpa-onnx models downloaded once from Hugging Face: Russian, English, Whisper multilingual, or any compatible model you find by search or link.
- Audio never leaves the phone. Only the recognized text is sent.
- End-to-end encryption: messages are encrypted with AES-256-GCM using a key derived from the room secret. The relay only sees ciphertext.
- Rooms by secret, no accounts. A random code (XXXX-XXXX-XXXX-XXXX) or your own phrase of 12+ characters.
- A 4-character check code on the glasses and in the phone status confirms everyone typed the same secret.
- The room keeps the last 100 messages, so people who join later see recent history.
- Optional access key if your relay requires one.

Limitations
- No public server is provided. Without your own relay the app cannot send or receive anything.
- Up to 20 people per room.
- An empty room is deleted within 5 minutes, together with its history.
- Models need roughly 30 MB to 1 GB of storage and memory depending on the model; models over 150 MB use a lot of phone memory.
- A self-chosen phrase is only as strong as the phrase. Anyone who knows the secret can read the whole room history.
- Internet is needed once to download a model.
