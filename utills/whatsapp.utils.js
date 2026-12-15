import {
    makeWASocket,
    DisconnectReason,
    useMultiFileAuthState,
    fetchLatestWaWebVersion,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pino from "pino";
import axios from "axios";
import Device from "../models/device.model.js";
import { sendDisconnectWebhook } from "./webhook.utils.js";

const __filename = fileURLToPath(import.meta.url);
export const __dirname = path.dirname(__filename);
export const SESSION_DIR = path.resolve(__dirname, "../session");

const AUTH_PREFIX = "auth_client-";

// ---------------------------------------------------------------------------
// Settings (all optional, see .env.example)
// ---------------------------------------------------------------------------
const num = (value, fallback) => {
    const n = Number(value);
    return value !== undefined && value !== "" && Number.isFinite(n) && n >= 0 ? n : fallback;
};

const settings = () => ({
    // 0 = never give up
    maxReconnectAttempts: num(process.env.RECONNECT_MAX_ATTEMPTS, 10),
    reconnectBaseDelay: num(process.env.RECONNECT_BASE_DELAY_MS, 2000),
    reconnectMaxDelay: num(process.env.RECONNECT_MAX_DELAY_MS, 60000),
    pendingQrTtl: num(process.env.PENDING_QR_TTL_MS, 5 * 60 * 1000),
    resultTimeout: num(process.env.QR_RESULT_TIMEOUT_MS, 60000),
    restoreDelay: num(process.env.RESTORE_DELAY_MS, 10000),
});

// The phone unlinked this device, or another client took the session over:
// the credentials are useless, so the session is dead.
const TERMINAL_CODES = new Set([
    DisconnectReason.loggedOut, // 401
    DisconnectReason.forbidden, // 403
    DisconnectReason.multideviceMismatch, // 411
    DisconnectReason.connectionReplaced, // 440
]);

const logger = pino({ level: process.env.BAILEYS_LOG_LEVEL || "error" });

// ---------------------------------------------------------------------------
// In-memory state
// ---------------------------------------------------------------------------

// apikey -> socket, ONLY while the connection is open. Used by the controllers.
export const sessions = {};

// apikey -> client record for every socket we own (pairing, open or reconnecting).
// { apikey, sock, status: 'connecting'|'qr'|'open'|'reconnecting', startedAt, retries,
//   stopping, reconnectTimer, finish }
const clients = new Map();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const withTimeout = (promise, ms) =>
    Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms))]);

export const isValidApikey = (apikey) => typeof apikey === "string" && apikey.length > 0 && !/[\\/\0]/.test(apikey);

export const authFolderFor = (apikey) => path.join(SESSION_DIR, `${AUTH_PREFIX}${apikey}`);

export const apikeyFromDir = (dir) => (dir.startsWith(AUTH_PREFIX) ? dir.slice(AUTH_PREFIX.length) : null);

export const ensureSessionDir = () => fs.mkdirSync(SESSION_DIR, { recursive: true });

export const removeAuthFolder = (apikey) => {
    const folder = authFolderFor(apikey);
    if (!fs.existsSync(folder)) return false;
    fs.rmSync(folder, { recursive: true, force: true });
    return true;
};

// True when the folder holds credentials of a device that finished pairing.
export const hasPairedCreds = (apikey) => {
    try {
        const creds = JSON.parse(fs.readFileSync(path.join(authFolderFor(apikey), "creds.json"), "utf8"));
        return Boolean(creds?.me?.id);
    } catch {
        return false;
    }
};

export const jidToPhone = (jid) => (jid ? String(jid).split(/[:@]/)[0] : "Unknown");

export const isClientActive = (apikey) => clients.has(apikey);

const deviceInfo = (sock) => ({
    phone: jidToPhone(sock?.user?.id),
    name: sock?.user?.name || sock?.user?.verifiedName || "Device",
});

let cachedVersion = null;
let cachedVersionAt = 0;
const getWaVersion = async () => {
    if (cachedVersion && Date.now() - cachedVersionAt < 6 * 60 * 60 * 1000) return cachedVersion;
    try {
        const { version } = await fetchLatestWaWebVersion();
        if (version) {
            cachedVersion = version;
            cachedVersionAt = Date.now();
        }
    } catch (error) {
        console.log(`[wa] Could not fetch latest WA Web version: ${error.message}`);
    }
    return cachedVersion;
};

// Stops a socket we own. Never logs the device out, so its credentials stay valid.
const stopClient = (client, { removeAuth = false, result } = {}) => {
    client.stopping = true;
    if (client.reconnectTimer) {
        clearTimeout(client.reconnectTimer);
        client.reconnectTimer = null;
    }
    if (clients.get(client.apikey) === client) clients.delete(client.apikey);
    if (client.sock && sessions[client.apikey] === client.sock) delete sessions[client.apikey];

    if (client.sock) {
        if (removeAuth) {
            // stop late credential writes from recreating the folder we are about to delete
            try { client.sock.ev.removeAllListeners("creds.update"); } catch { }
        }
        Promise.resolve()
            .then(() => client.sock.end(undefined))
            .catch(() => { });
    }

    client.finish?.(result || { success: false, message: "Session was stopped or replaced by a newer request" });
    if (removeAuth) removeAuthFolder(client.apikey);
};

// ---------------------------------------------------------------------------
// Device status in the database
// ---------------------------------------------------------------------------
const markDeviceConnected = async (apikey, sock) => {
    const { phone, name } = deviceInfo(sock);

    // A different phone previously linked with this apikey: that record is stale.
    await Device.deleteMany({ apikey, phone: { $ne: phone } });

    const device = await Device.findOne({ phone });
    if (!device) {
        await Device.create({
            name,
            status: "Connected",
            phone,
            apikey,
            connected_At: new Date(),
            disconnected_At: null,
        });
        return;
    }

    const previousKey = device.apikey;
    if (previousKey !== apikey) {
        // Same phone was re-linked under a new apikey: the old session is obsolete.
        const old = clients.get(previousKey);
        if (old) {
            old.stopping = true;
            try { await withTimeout(old.sock.logout(), 10000); } catch { }
            stopClient(old, { removeAuth: true });
        } else {
            removeAuthFolder(previousKey);
        }
        console.log(`[wa] Phone ${phone} moved from apikey ${previousKey} to ${apikey}, old session removed`);
    }

    const alreadyConnected = device.status === "Connected" && previousKey === apikey && device.connected_At;
    device.status = "Connected";
    device.apikey = apikey;
    if (name !== "Device") device.name = name;
    if (!alreadyConnected) device.connected_At = new Date();
    device.disconnected_At = null;
    await device.save();
};

// Marks a device Disconnected and sends the webhook, once per transition.
export const markDeviceDisconnected = async (apikey, { phone, name, reason } = {}) => {
    const device = await Device.findOneAndUpdate(
        { apikey, status: { $ne: "Disconnected" } },
        { status: "Disconnected", disconnected_At: new Date(), connected_At: null },
        { new: true }
    );
    if (!device) return false;

    console.log(`[wa] Device ${device.phone} (${apikey}) marked Disconnected: ${reason || "unknown reason"}`);
    await sendDisconnectWebhook({
        apikey,
        phone: phone && phone !== "Unknown" ? phone : device.phone,
        name: name && name !== "Device" ? name : device.name,
    });
    return true;
};

// The session can never come back: drop the socket, the credentials and update the DB.
const killSession = async (client, reason) => {
    const info = deviceInfo(client.sock);
    stopClient(client, { removeAuth: true, result: { success: false, message: reason } });
    await markDeviceDisconnected(client.apikey, { ...info, reason });
};

// ---------------------------------------------------------------------------
// Connection lifecycle
// ---------------------------------------------------------------------------
const handleClose = async (client, state, error) => {
    const { apikey, sock } = client;
    const statusCode = error?.output?.statusCode;

    if (sessions[apikey] === sock) delete sessions[apikey];
    if (client.stopping || clients.get(apikey) !== client) return;

    const paired = Boolean(state.creds?.me?.id);

    // Pairing never finished: QR expired (408 "QR refs attempts ended") or the link failed.
    if (!paired) {
        const message = statusCode === DisconnectReason.timedOut ? "QR code expired" : `Connection closed before pairing (${statusCode ?? "unknown"})`;
        console.log(`[wa] ${apikey}: ${message}, pending session removed`);
        stopClient(client, { removeAuth: true, result: { success: false, message } });
        return;
    }

    if (TERMINAL_CODES.has(statusCode)) {
        await killSession(client, `logged out or replaced (code ${statusCode})`);
        return;
    }

    // Anything else (408 connection lost, 428, 500, 503, 515 restart required...) is transient:
    // the credentials are still valid, so reconnect with backoff.
    const { maxReconnectAttempts, reconnectBaseDelay, reconnectMaxDelay } = settings();
    client.retries += 1;

    if (maxReconnectAttempts > 0 && client.retries > maxReconnectAttempts) {
        await killSession(client, `could not reconnect after ${maxReconnectAttempts} attempts (last code ${statusCode ?? "unknown"})`);
        return;
    }

    const delay = statusCode === DisconnectReason.restartRequired
        ? 0
        : Math.min(reconnectBaseDelay * 2 ** (client.retries - 1), reconnectMaxDelay);

    client.status = "reconnecting";
    console.log(`[wa] ${apikey}: connection closed (code ${statusCode ?? "unknown"}), reconnect #${client.retries} in ${delay}ms`);

    client.reconnectTimer = setTimeout(() => {
        client.reconnectTimer = null;
        if (client.stopping || clients.get(apikey) !== client) return;
        connectToWhatsApp(apikey).catch((err) => console.log(`[wa] Reconnect failed for ${apikey}: ${err.message}`));
    }, delay);
};

const handleConnectionUpdate = async (client, state, update) => {
    const { apikey, sock } = client;
    if (client.stopping || clients.get(apikey) !== client) return;

    const { connection, lastDisconnect, qr } = update;

    if (qr) {
        client.status = "qr";
        try {
            const qrCode = await qrcode.toDataURL(qr);
            client.finish({ success: true, qrCode, apikey });
        } catch (err) {
            client.finish({ success: false, message: err.message });
        }
    }

    if (connection === "open") {
        client.status = "open";
        client.retries = 0;
        sessions[apikey] = sock;
        try {
            await markDeviceConnected(apikey, sock);
        } catch (err) {
            console.log(`[wa] Could not save device ${apikey}: ${err.message}`);
        }
        console.log(`[wa] ${apikey} connected as ${deviceInfo(sock).phone}`);
        client.finish({ success: true, message: "Connected", apikey });
    }

    if (connection === "close") {
        await handleClose(client, state, lastDisconnect?.error);
    }
};

const messagePayload = async (message, phone) => {
    try {
        const payload = {
            message,
            phone,
            ip: process.env.PAYLOAD_IP || "89.250.74.194",
        };

        const response = await axios.post(process.env.PAYLOAD_URL, payload, { timeout: 15000 });
        if (response?.data?.message) {
            console.log("Payload response sent to backend:", response.data);
            return response.data.message;
        }
        return null;
    } catch (error) {
        console.log("Error in messagePayload:", error.message);
        return null;
    }
};

// Opens (or re-opens) the socket for an apikey.
// Resolves with { success, qrCode } when a QR is shown, { success, message: 'Connected' } when
// it connects with saved credentials, or { success: false, message } when it fails. Never hangs.
export const connectToWhatsApp = async (apikey) => {
    if (!isValidApikey(apikey)) throw new Error("Invalid apikey");

    const previous = clients.get(apikey);
    const client = {
        apikey,
        sock: null,
        status: "connecting",
        startedAt: Date.now(),
        retries: previous?.retries ?? 0,
        stopping: false,
        reconnectTimer: null,
        finish: null,
    };
    if (previous) stopClient(previous);
    clients.set(apikey, client);

    let state, saveCreds, version;
    try {
        ensureSessionDir();
        ({ state, saveCreds } = await useMultiFileAuthState(authFolderFor(apikey)));
        version = await getWaVersion();
    } catch (err) {
        if (clients.get(apikey) === client) clients.delete(apikey);
        console.log(`connectToWhatsApp failed for ${apikey}: ${err.message}`);
        throw err;
    }

    // a newer request for the same apikey replaced this one while we were loading
    if (client.stopping) return { success: false, message: "Session was stopped or replaced by a newer request" };

    const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        markOnlineOnConnect: false,
    });
    client.sock = sock;

    return new Promise((resolve) => {
        let done = false;
        const timer = setTimeout(
            () => client.finish({ success: false, message: "Timed out waiting for WhatsApp" }),
            settings().resultTimeout
        );
        client.finish = (result) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(result);
        };

        sock.ev.on("creds.update", saveCreds);

        sock.ev.on("connection.update", (update) => {
            handleConnectionUpdate(client, state, update).catch((err) =>
                console.log(`Connection update error for ${apikey}: ${err.message}`)
            );
        });

        sock.ev.on("messages.upsert", async (m) => {
            try {
                if (m.type !== "notify" || !m.messages?.length) return;
                const msg = m.messages[0];
                if (msg.key.fromMe) return;

                const senderJid = msg.key.remoteJidAlt || msg.key.remoteJid;
                const sender = senderJid?.split("@")[0];
                const body =
                    msg.message?.conversation ||
                    msg.message?.extendedTextMessage?.text ||
                    msg.message?.ephemeralMessage?.message?.extendedTextMessage?.text ||
                    "";

                // Auto-reply (disabled, as in the original code). To enable, uncomment:
                // const answer = body.trim().toLowerCase();
                // if (answer === "yes" || answer === "no") {
                //     const responseMessage = await messagePayload(answer, sender);
                //     if (responseMessage) await sock.sendMessage(senderJid, { text: responseMessage });
                // }
                void sender; void body; void messagePayload;
            } catch (err) {
                console.log(`Message handling error: ${err.message}`);
            }
        });
    });
};

// Logs the device out of WhatsApp and removes everything we hold for it. Used by delete-device.
export const logoutAndRemoveSession = async (apikey) => {
    const client = clients.get(apikey);
    const openSock = sessions[apikey];
    const hadSession = Boolean(openSock);

    if (client) client.stopping = true;
    if (openSock) {
        try {
            await withTimeout(openSock.logout(), 10000);
        } catch (err) {
            console.log(`[wa] Logout error for ${apikey}: ${err.message}`);
        }
    }
    if (client) stopClient(client);
    delete sessions[apikey];

    const removed = removeAuthFolder(apikey);
    return { hadSession, removed };
};

// Closes every socket without logging out (credentials are kept). Used on shutdown.
export const closeAllSessions = () => {
    for (const client of [...clients.values()]) stopClient(client, { result: { success: false, message: "Server shutting down" } });
};

// ---------------------------------------------------------------------------
// Startup restore + periodic health check
// ---------------------------------------------------------------------------
let restoreInProgress = false;

export const restoreSessions = async () => {
    restoreInProgress = true;
    try {
        ensureSessionDir();
        const devices = await Device.find();
        const byApikey = new Map(devices.map((d) => [d.apikey, d]));

        // 1. Clean the session folder: orphans (no device) and unfinished pairings.
        for (const dir of fs.readdirSync(SESSION_DIR)) {
            const apikey = apikeyFromDir(dir);
            if (!apikey || !fs.statSync(path.join(SESSION_DIR, dir)).isDirectory()) continue;

            if (!byApikey.has(apikey) || !hasPairedCreds(apikey)) {
                removeAuthFolder(apikey);
                console.log(`[restore] Removed unused session folder ${dir}`);
            }
        }

        // 2. Devices that claim to be Connected but have no credentials are dead.
        for (const device of devices) {
            if (device.status === "Connected" && !hasPairedCreds(device.apikey)) {
                await markDeviceDisconnected(device.apikey, { reason: "no saved session on server start" });
            }
        }

        // 3. Reconnect every device that still has credentials.
        const toRestore = devices.filter((d) => hasPairedCreds(d.apikey));
        console.log(`[restore] Restoring ${toRestore.length} session(s)`);
        for (const device of toRestore) {
            connectToWhatsApp(device.apikey).catch((e) => console.log(`restore failed for ${device.apikey}: ${e.message}`));
            await sleep(settings().restoreDelay);
        }
    } catch (error) {
        console.log("[restore] Error:", error);
    } finally {
        restoreInProgress = false;
    }
};

// Makes the database match reality and removes dead sessions. Runs from a cron.
export const checkSessionsHealth = async () => {
    if (restoreInProgress) {
        console.log("[health] Skipped: sessions are still being restored");
        return;
    }
    const { pendingQrTtl, restoreDelay } = settings();
    const now = Date.now();
    const summary = { revived: 0, markedDisconnected: 0, markedConnected: 0, zombies: 0, expiredPairings: 0 };

    // Pairings nobody finished (Baileys normally closes them itself after ~2-3 min).
    for (const client of [...clients.values()]) {
        if (client.status !== "open" && !hasPairedCreds(client.apikey) && now - client.startedAt > pendingQrTtl) {
            stopClient(client, { removeAuth: true, result: { success: false, message: "QR code expired" } });
            summary.expiredPairings++;
        }
    }

    // Open sockets whose websocket died without telling us.
    for (const client of [...clients.values()]) {
        if (client.status === "open" && client.sock?.ws?.isClosed) {
            console.log(`[health] ${client.apikey}: socket is dead, reconnecting`);
            summary.zombies++;
            connectToWhatsApp(client.apikey).catch((e) => console.log(`[health] Reconnect failed for ${client.apikey}: ${e.message}`));
        }
    }

    const devices = await Device.find();
    for (const device of devices) {
        const client = clients.get(device.apikey);

        if (device.status === "Connected") {
            if (client) continue; // open, pairing or reconnecting: handled by the lifecycle

            if (hasPairedCreds(device.apikey)) {
                // Not running but credentials exist (e.g. lost after an error): try to bring it back.
                console.log(`[health] ${device.apikey}: Connected in DB but not running, reconnecting`);
                summary.revived++;
                connectToWhatsApp(device.apikey).catch((e) => console.log(`[health] Revive failed for ${device.apikey}: ${e.message}`));
                await sleep(Math.min(restoreDelay, 5000));
            } else {
                await markDeviceDisconnected(device.apikey, { reason: "no running session and no saved credentials" });
                summary.markedDisconnected++;
            }
        } else if (client?.status === "open" && sessions[device.apikey]) {
            // DB says Disconnected but it is actually online.
            await Device.updateOne(
                { _id: device._id },
                { status: "Connected", connected_At: new Date(), disconnected_At: null }
            );
            summary.markedConnected++;
        }
    }

    console.log(`[health] ${clients.size} active socket(s), ${Object.keys(sessions).length} open |`, JSON.stringify(summary));
};
