// Mock backend that receives the app's webhooks and logs every payload.
//
//   npm run mock               (port from MOCK_PORT in .env.local, default 4000)
//
// Endpoints
//   POST /webhook/disconnect   -> DISCONNECT_WEBHOOK (device logged out / dead)
//   POST /webhook/payload      -> PAYLOAD_URL (auto-reply backend), answers { message }
//   ANY  /anything-else        -> logged too
//   GET  /logs                 -> last 200 received webhooks as JSON
//   DELETE /logs               -> clear them
//
// Every request is also appended to mock/webhooks.log (one JSON object per line).
import "../config/env.js";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_FILE = path.join(__dirname, "webhooks.log");
const port = Number(process.env.MOCK_PORT) || 4000;

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

const received = [];

const record = (req) => {
  const entry = {
    at: new Date().toISOString(),
    method: req.method,
    path: req.originalUrl,
    body: req.body ?? null,
  };
  received.push(entry);
  if (received.length > 200) received.shift();
  fs.appendFile(LOG_FILE, JSON.stringify(entry) + "\n", () => { });

  console.log(`\n[${entry.at}] ${entry.method} ${entry.path}`);
  console.log(JSON.stringify(entry.body, null, 2));
  return entry;
};

app.get("/", (req, res) => res.json({ ok: true, endpoints: ["/webhook/disconnect", "/webhook/payload", "/logs"] }));
app.get("/logs", (req, res) => res.json({ count: received.length, webhooks: received }));
app.delete("/logs", (req, res) => {
  received.length = 0;
  res.json({ ok: true });
});

app.post("/webhook/disconnect", (req, res) => {
  record(req);
  res.json({ success: true, message: "Disconnect received" });
});

app.post("/webhook/payload", (req, res) => {
  record(req);
  const answer = String(req.body?.message || "").toLowerCase();
  res.json({ success: true, message: `Mock backend received "${answer}" from ${req.body?.phone}` });
});

app.use((req, res) => {
  record(req);
  res.json({ success: true });
});

app.listen(port, () => {
  console.log(`Mock webhook server listening on http://localhost:${port}`);
  console.log(`Logging to ${LOG_FILE}`);
});
