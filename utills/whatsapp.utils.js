import {
    makeWASocket,
    DisconnectReason,
    useMultiFileAuthState,
    fetchLatestWaWebVersion,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode";
import fs from "fs";
import path from "path";
import { dirname } from "path";
import { fileURLToPath } from "url";
import Device from "../models/device.model.js";
import axios from "axios";
const __filename = fileURLToPath(import.meta.url);
export const __dirname = dirname(__filename);



export const sessions = {};

const messagePayload = async (message, phone) => {

    console.log(message, phone)
    try {

        const payload = {
            message,
            phone,
            ip: '89.250.74.194'
        };

        const response = await axios.post(process.env.PAYLOAD_URL, payload);
        if (response?.data?.message) {
            console.log('Payload response sent to backend:', response.data);
            return response.data.message;
        }

        return null;

    } catch (error) {
        console.log('Error in messagePayload:', error.message);
        return null;
    }
};

export const connectToWhatsApp = (apikey) => {
    return new Promise(async (resolve, reject) => {
        try {
            const authFolder = path.join(__dirname, `../session/auth_client-${apikey}`);
            const { state, saveCreds } = await useMultiFileAuthState(authFolder);

            const { version } = await fetchLatestWaWebVersion();

            const sock = makeWASocket({
                version,
                printQRInTerminal: false,
                markOnlineOnConnect: false,
                //                version: [2, 3000, 1033893291],
                auth: state,
            });

            sock.ev.on("connection.update", async (update) => {
                try {
                    const { connection, lastDisconnect, qr } = update;

                    if (connection === "open") {
                        sessions[apikey] = sock;
                        const phone = sock.user?.id?.split(":")[0] || "Unknown";
                        let device = await Device.findOne({ phone });
                        if (!device) {
                            device = new Device({
                                name: sock?.user?.name || "Device",
                                status: "Connected",
                                phone,
                                apikey,
                                connected_At: new Date(),
                                disconnected_At: null,
                            });
                            await device.save();
                        }
                        else if (device.status === "Disconnected") {
                            device.status = "Connected";
                            device.apikey = apikey;
                            device.connected_At = new Date();
                            device.disconnected_At = null;
                            await device.save();
                        }
                        else if (device.status === "Connected" && apikey !== device.apikey) {
                            const clientAuthFolder = path.join(__dirname, `../session/auth_client-${apikey}`);
                            if (fs.existsSync(clientAuthFolder)) fs.rmSync(clientAuthFolder, { recursive: true, force: true });
                            delete sessions[apikey];
                            device.apikey = apikey;
                            device.connected_At = new Date();
                            device.disconnected_At = null;
                            await device.save();
                        }
                        resolve({ success: true, message: "Connected", apikey });
                    }
                    if (qr) {
                        try {
                            const qrCodeBase64 = await qrcode.toDataURL(qr);
                            resolve({ success: true, qrCode: qrCodeBase64, apikey });
                        } catch (err) {
                            reject(err);
                        }
                    }
                    if (connection === "close") {
                        const err = lastDisconnect?.error;
                        const statusCode = err?.output?.statusCode;
                        const shouldReconnect = statusCode !== DisconnectReason.loggedOut && statusCode !== 408;

                        if (statusCode === 408) {
                            console.log("QR expired or attempts ended, killing socket...");
                            try {
                                sock.ev.removeAllListeners();
                                sock.ws?.close();
                                sock.ws = undefined;
                                sock.end = () => { };
                                sock.logout = async () => { };
                                delete sessions[apikey];

                                const clientAuthFolder = path.join(__dirname, `../session/auth_client-${apikey}`);
                                if (fs.existsSync(clientAuthFolder)) {
                                    fs.rmSync(clientAuthFolder, { recursive: true, force: true });
                                }

                                console.log(`Client ${apikey} destroyed due to QR expiry ✅`);
                            } catch (logoutErr) {
                                console.log(`Force kill error: ${logoutErr.message}`);
                            }
                            return;
                        }

                        if (!shouldReconnect) {
                            try {
                                const phone = sock.user?.id?.split(":")[0] || "Unknown";
                                const name = sock.user?.name || "Device";

                                try {
                                    await axios.post(process.env.DISCONNECT_WEBHOOK, {
                                        apikey,
                                        status: "Disconnected",
                                        device_num: phone,
                                        device_name: name,
                                    });

                                } catch (webhookError) {
                                    console.log(webhookError.message || 'Error on webhook url')
                                }

                                await Device.findOneAndUpdate(
                                    { apikey },
                                    { status: "Disconnected", disconnected_At: new Date(), connected_At: null }
                                );

                                delete sessions[apikey];
                                const clientAuthFolder = path.join(__dirname, `../session/auth_client-${apikey}`);
                                if (fs.existsSync(clientAuthFolder)) {
                                    fs.rmSync(clientAuthFolder, { recursive: true, force: true });
                                }

                                try {
                                    await sock.logout();
                                } catch (logoutErr) {
                                    console.log(`Logout error during cleanup: ${logoutErr.message}`);
                                }
                            } catch (cleanupErr) {
                                console.log(`Disconnect cleanup error: ${cleanupErr.message}`);
                            }
                        } else {
                            connectToWhatsApp(apikey);
                        }
                    }
                } catch (err) {
                    console.log(`Connection update error for ${apikey}: ${err.message}`);
                }
            });

            sock.ev.on("creds.update", saveCreds);

            sock.ev.on("messages.upsert", async (m) => {
                try {

                    if (m.type === "notify" && m.messages?.length > 0) {
                        const msg = m.messages[0];
                        if (msg.key.fromMe) return;

                        const sender = msg.key.remoteJidAlt.split("@")[0];
                        const body =
                            msg.message?.conversation ||
                            msg.message?.extendedTextMessage?.text ||
                            msg.message?.ephemeralMessage?.message?.extendedTextMessage?.text ||
                            "";
                        //if (["yes", "YES", "Yes"].includes(body)) {
                        //const responseMessage = await messagePayload('yes', sender);
                        //if (responseMessage) {
                        //await sock.sendMessage(msg.key.remoteJidAlt, {text: responseMessage});
                        //}
                        //}else if (["no", "NO", "No"].includes(body)) {
                        //const responseMessage = await messagePayload('no', sender);
                        //if (responseMessage) {
                        //await sock.sendMessage(msg.key.remoteJidAlt, {text: responseMessage});
                        //}
                        //}
                    }
                } catch (err) {
                    console.log(`Message handling error: ${err.message}`);
                }
            });

        } catch (err) {
            console.log(`connectToWhatsApp failed for ${apikey}: ${err.message}`);
            reject(err);
        }
    });
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const restoreSessions = async () => {
    try {
        const sessionDirs = fs.readdirSync("./session");
        const devices = await Device.find();
        if (sessionDirs) {
            for (const dir of sessionDirs) {
                const sessionPath = path.join(__dirname, `../session/${dir}`);

                if (fs.statSync(sessionPath).isDirectory()) {
                    const apikey = dir.replace("auth_client-", "");
                    const scan = devices.find((device) => device.apikey == apikey);
                    if (!scan) {
                        continue;
                    }
                    connectToWhatsApp(apikey).catch((e) => console.log(`restore failed for ${apikey}: ${e.message}`));
                    await sleep(10000)
                }
            }
        }
    } catch (error) {
        console.log(error);
    }
};
