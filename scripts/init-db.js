// Creates the database, its collections, indexes and the cron entries.
//
//   npm run db:init          -> uses .env.local (local MongoDB)
//   node scripts/init-db.js  -> uses .env (production) - safe to run, nothing is deleted
import "../config/env.js";
import mongoose from "mongoose";
import connectDb from "../db/db.js";
import Device from "../models/device.model.js";
import Message from "../models/message.model.js";
import Cron from "../models/cron.model.js";
import { createCrons } from "../utills/cron.utils.js";

try {
  await connectDb();

  for (const Model of [Device, Message, Cron]) {
    try {
      await Model.createCollection();
    } catch (err) {
      if (err.codeName !== "NamespaceExists") throw err;
    }
    await Model.syncIndexes();
    console.log(`Collection ready: ${Model.collection.collectionName}`);
  }

  await createCrons();

  const collections = await mongoose.connection.db.listCollections().toArray();
  console.log(`Database "${mongoose.connection.name}" has: ${collections.map((c) => c.name).join(", ")}`);
} catch (err) {
  console.error("init-db failed:", err.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
