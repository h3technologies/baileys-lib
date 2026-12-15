import app from "./app.js"
import http from "http";
import { restoreSessions } from "./utills/whatsapp.utils.js";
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
connectDb().then(() => {
  server.listen(port, async () => {
    await createCrons();
    runCrons();
    await restoreSessions();
    console.log(`Server is working on http://localhost:${port}`);
  });
}).catch((err) => {
  console.error("Database connection failed:", err);

})
