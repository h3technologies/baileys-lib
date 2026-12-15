# WhatsApp API (Baileys)

Express + MongoDB service that links WhatsApp devices by QR code and sends messages.

## Run locally

Requires Node 20+ and MongoDB running on `127.0.0.1:27017`.

```bash
npm install
npm run db:init     # creates the "baileys_lib" database, collections and indexes (safe to re-run)
npm run mock        # terminal 1: mock backend on :4000, logs every webhook payload
npm run dev         # terminal 2: API on :5000 with .env.local, restarts on code changes
```

Local settings live in `.env.local`. Production uses `.env`. See `.env.example` for every option.

Webhooks received by the mock are printed in its terminal, saved to `mock/webhooks.log`
and visible at http://localhost:4000/logs.

## Endpoints (base `/whatsapp/api`)

| Method | Path | Notes |
|---|---|---|
| GET | `/get-qr/:apikey` | Returns `qrCode` (base64 PNG) to scan |
| POST | `/send-message` | Body `{ apikey, to, msg }` |
| DELETE | `/delete-device/:apikey` | Logs out, deletes device and session |
| GET | `/get-device-status?apikey=` | `Connected` / `Disconnected` |
| GET | `/get-all-devices?apikey=ADMIN_API_KEY` | Admin only |

## Session lifecycle

- **Network drop / WhatsApp restart**: reconnects with backoff (2s, 4s, 8s … max 60s).
  After `RECONNECT_MAX_ATTEMPTS` failures the device is treated as dead.
- **Logged out from the phone / replaced / banned**: device set to `Disconnected`,
  `DISCONNECT_WEBHOOK` called once, session folder deleted.
- **QR never scanned**: pending session deleted when the QR expires.
- **Health check cron** (`HEALTH_CHECK_CRON`, default every 5 min): marks devices that are
  `Connected` in the DB but have no session as `Disconnected` (with webhook), revives devices
  whose credentials still exist, reconnects dead sockets, removes stale pairings.
- **Startup**: removes orphan session folders, marks devices without credentials as
  `Disconnected`, then reconnects the rest.

## Deploy

1. Copy the code to the server (no `node_modules`, `session`, `.env.local`).
2. Create `.env` on the server from `.env.example` (`DB_URI`, `PORT`, `ADMIN_API_KEY`, webhooks).
3. `npm ci --omit=dev`
4. `node scripts/init-db.js` once (creates indexes, nothing is deleted).
5. Start with a process manager, **one instance only** (sessions live in memory and in `session/`):

   ```bash
   pm2 start server.js --name whatsapp-api
   pm2 save
   ```

Keep the `session/` folder on persistent disk. Deleting it logs every device out.
Do not run the same `session/` folder on two machines at once. WhatsApp will kick both (code 440).
