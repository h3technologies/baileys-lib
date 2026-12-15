import cron from "node-cron";
import Message from "../models/message.model.js";
import Cron from "../models/cron.model.js";
import Device from "../models/device.model.js";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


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

export const createCrons = async () => {
  const cronsArr = [
    { name: "Delete Logs" },
    { name: "Delete Session Dir" }
  ];

  for (const cronItem of cronsArr) {
    const findCron = await Cron.findOne({ name: cronItem.name });

    if (!findCron) {
      await Cron.create({ name: cronItem.name });
      console.log(`Cron created: ${cronItem.name}`);
    }
  }

};

const deleteTwoDaysLog = async () => {
  try {

    const twoDaysAgo = new Date();
    twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);

    const result = await Message.deleteMany({
      createdAt: { $lte: twoDaysAgo },
    });

    console.log(`Deleted ${result.deletedCount} messages older than 2 days`);
  } catch (error) {
    console.error("Error deleting 2 days old logs:", error.message);
  }
};

const deleteEmptySessionsDir = async () => {
  try {
    const sessionDirs = await fs.readdir("./session");
    const devices = await Device.find();

    for (const dir of sessionDirs) {
      const sessionPath = path.join(__dirname, `../session/${dir}`);
      const stats = await fs.stat(sessionPath);

      if (stats.isDirectory()) {
        const apikey = dir.replace("auth_client-", "");
        const scan = devices.find((device) => device.apikey === apikey);

        if (!scan || scan.status === "Disconnected") {
          await fs.rm(sessionPath, { recursive: true, force: true });
          console.log(`Deleted unused/disconnected session: ${dir}`);
        }
      }
    }
  } catch (error) {
    console.error("Error in deleteEmptySessionsDir:", error.message);
  }
};


const runCronWithStatus = (cronName, cronFunction) => {
  return async () => {
    const cronEntry = await Cron.findOne({ name: cronName });
    if (!cronEntry) return;

    if (cronEntry.status) {
      console.log(`${cronName} skipped, it's running`);
      return;
    }

    const startTime = new Date();

    try {
      cronEntry.status = true;
      cronEntry.runTime = formatDate(startTime);
      await cronEntry.save();

      console.log(`Running cron job: ${cronName}`);
      await cronFunction();

    } catch (error) {
      console.error(`Error running cron ${cronName}:`, error.message);
    } finally {
      const endTime = new Date();
      const durationMs = endTime - startTime;
      const durationSec = (durationMs / 1000).toFixed(2);

      cronEntry.status = false;
      cronEntry.processTime = `${durationSec} seconds`;
      await cronEntry.save();
      console.log(`Cron job finished: ${cronName} | Duration: ${durationSec} seconds`);
    }
  };
};


export const runCrons = () => {
  cron.schedule("0 */2 * * *", runCronWithStatus("Delete Logs", deleteTwoDaysLog));
  cron.schedule("0 */3 * * *", runCronWithStatus("Delete Session Dir", deleteEmptySessionsDir));

  // cron.schedule("* * * * *", runCronWithStatus("Delete Session Dir", deleteEmptySessionsDir));


}



