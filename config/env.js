// Loads environment variables. Import this FIRST in every entry point (server.js, scripts, mock).
//
//   node server.js            -> loads .env        (production / deploy)
//   node server.js --local    -> loads .env.local  (local development)
//   APP_ENV=local node ...    -> loads .env.local
//
// Only one file is loaded, so local runs never touch the production database.
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const isLocal = process.argv.includes("--local") || process.env.APP_ENV === "local";
export const envFile = isLocal ? ".env.local" : ".env";

const envPath = path.join(rootDir, envFile);
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath, quiet: true });
  console.log(`[env] Loaded ${envFile}`);
} else {
  console.warn(`[env] ${envFile} not found, using process environment variables only`);
}
