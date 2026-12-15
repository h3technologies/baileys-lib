import cron from "node-cron";
import fs from "fs/promises";
import path from "path";
import Message from "../models/message.model.js";
import Cron from "../models/cron.model.js";
import Device from "../models/device.model.js";
import {
  SESSION_DIR,
  apikeyFromDir,
  checkSessionsHealth,
  ensureSessionDir,
  isClientActive,
} from "./whatsapp.utils.js";

export const formatDate = (date) => {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();

  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  hours = String(hours).padStart(2, '0');

  return `${day}/${month}/${year} ${hours}:${minutes} ${ampm}`;
}

const CRONS = {
  deleteLogs: "Delete Logs",
  deleteSessionDir: "Delete Session Dir",
  healthCheck: "Session Health Check",
};

export const createCrons = async () => {
  for (const name of Object.values(CRONS)) {
    const findCron = await Cron.findOne({ name });
    if (!findCron) {
      await Cron.create({ name });
      console.log(`Cron created: ${name}`);
    }
  }

  // If the server was killed while a job was running its lock stays "true" forever
  // and the job never runs again. Nothing can be running at startup, so release all locks.
  await Cron.updateMany({ status: true }, { status: false });
};

const deleteTwoDaysLog = async () => {
  const twoDaysAgo = new Date();
  twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);

  const result = await Message.deleteMany({
    createdAt: { $lte: twoDaysAgo },
  });

  console.log(`Deleted ${result.deletedCount} messages older than 2 days`);
};

// Removes session folders of devices that are gone or logged out.
// Folders that a live socket is using (pairing / reconnecting) are never touched.
const deleteEmptySessionsDir = async () => {
  ensureSessionDir();
  const sessionDirs = await fs.readdir(SESSION_DIR);
  const devices = await Device.find();

  for (const dir of sessionDirs) {
    const apikey = apikeyFromDir(dir);
    if (!apikey || isClientActive(apikey)) continue;

    const sessionPath = path.join(SESSION_DIR, dir);
    const stats = await fs.stat(sessionPath);
    if (!stats.isDirectory()) continue;

    const device = devices.find((d) => d.apikey === apikey);
    if (!device || device.status === "Disconnected") {
      await fs.rm(sessionPath, { recursive: true, force: true });
      console.log(`Deleted unused/disconnected session: ${dir}`);
    }
  }
};

const runCronWithStatus = (cronName, cronFunction) => {
  return async () => {
    let cronEntry;
    try {
      cronEntry = await Cron.findOneAndUpdate(
        { name: cronName, status: { $ne: true } },
        { status: true, runTime: formatDate(new Date()) },
        { new: true }
      );
    } catch (error) {
      console.error(`Cron ${cronName} could not start:`, error.message);
      return;
    }
    if (!cronEntry) {
      console.log(`${cronName} skipped, it's running`);
      return;
    }

    const startTime = new Date();
    try {
      await cronFunction();
    } catch (error) {
      console.error(`Error running cron ${cronName}:`, error.message);
    } finally {
      const durationSec = ((new Date() - startTime) / 1000).toFixed(2);
      try {
        await Cron.updateOne({ _id: cronEntry._id }, { status: false, processTime: `${durationSec} seconds` });
      } catch (error) {
        console.error(`Cron ${cronName} could not release its lock:`, error.message);
      }
      console.log(`Cron job finished: ${cronName} | Duration: ${durationSec} seconds`);
    }
  };
};

const schedule = (expression, fallback, name, fn) => {
  const expr = expression && cron.validate(expression) ? expression : fallback;
  cron.schedule(expr, runCronWithStatus(name, fn));
  console.log(`Cron scheduled: ${name} (${expr})`);
};

export const runCrons = () => {
  schedule(process.env.DELETE_LOGS_CRON, "0 */2 * * *", CRONS.deleteLogs, deleteTwoDaysLog);
  schedule(process.env.DELETE_SESSION_DIR_CRON, "0 */3 * * *", CRONS.deleteSessionDir, deleteEmptySessionsDir);
  schedule(process.env.HEALTH_CHECK_CRON, "*/5 * * * *", CRONS.healthCheck, checkSessionsHealth);
};
