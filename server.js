import "./config/env.js"; // must be first: loads .env or .env.local
import app from "./app.js"
import http from "http";
import mongoose from "mongoose";
import { closeAllSessions, ensureSessionDir, restoreSessions } from "./utills/whatsapp.utils.js";
import { createCrons, runCrons } from "./utills/cron.utils.js";
import connectDb from "./db/db.js";


app.get("/", (req, res) => {
  const ip =
    req.ip ||
    req.headers["x-forwarded-for"]?.split(",")[0]

  console.log(`Request from IP: ${ip}`);
  res.send(`Server is running. Your IP Address: ${ip}`);
});


process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err.message);
  console.error(err.stack);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});


const port = process.env.PORT || 5000

const server = http.createServer(app);

const start = async () => {
  try {
    ensureSessionDir();
    await connectDb();
  } catch (err) {
    console.error("Database connection failed:", err.message);
    process.exit(1);
  }

  server.listen(port, async () => {
    console.log(`Server is working on http://localhost:${port}`);
    try {
      await createCrons();
      runCrons();
    } catch (err) {
      console.error("Cron setup failed:", err.message);
    }
    // Runs in the background so the API is usable while devices reconnect.
    restoreSessions();
  });
};

// Close sockets WITHOUT logging out, so devices reconnect on the next start.
let shuttingDown = false;
const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down...`);
  closeAllSessions();
  server.close();
  try { await mongoose.disconnect(); } catch { }
  setTimeout(() => process.exit(0), 500);
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

start();
