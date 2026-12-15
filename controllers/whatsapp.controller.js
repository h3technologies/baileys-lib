import {
  sessions,
  connectToWhatsApp,
  isValidApikey,
  jidToPhone,
  logoutAndRemoveSession,
} from "../utills/whatsapp.utils.js";
import { sendDisconnectWebhook } from "../utills/webhook.utils.js";
import Device from "../models/device.model.js";
import ErrorHandler from "../utills/errorhandler.utils.js";
import Message from "../models/message.model.js";


const getQr = async (req, res, next) => {
  try {
    const { apikey } = req.params;

    if (!apikey) return next(new ErrorHandler('apikey is required', 400))
    if (!isValidApikey(apikey)) return next(new ErrorHandler('Invalid apikey', 400))
    if (sessions[apikey]) return next(new ErrorHandler(`Session ${apikey} is already connected`, 400))

    const result = await connectToWhatsApp(apikey);
    if (!result?.qrCode) return next(new ErrorHandler(result?.message || 'Something went wrong while generating QR Code', 400))

    res.status(201).json({ success: true, qrCode: result.qrCode })
  } catch (error) {
    next(error)

  }
}

const sendMessage = async (req, res, next) => {

  try {
    const { apikey, to, msg } = req.body;

    if (!apikey) return next(new ErrorHandler("apikey is required", 400))
    if (!to || !msg) return next(new ErrorHandler("to and msg are required", 400))


    const session = sessions[apikey];
    if (!session) return next(new ErrorHandler("Whatsapp session not found", 404))

    const device = await Device.findOne({ apikey })
    if (!device) return next(new ErrorHandler("Whatsapp Device session not found", 404))
    if (device.status == 'Disconnected') return next(new ErrorHandler("Whatsapp session disconnected", 400));

    const result = await session.onWhatsApp(to);
    if (!result || !result[0]?.exists) return res.status(200).json({ success: false, isExist: false, message: "Whatsapp not found" });


    const findMessage = await Message.findOne({ to, msg });
    if (findMessage) return res.status(200).json({ success: true, message: "Message sent successfully" });

    const receiverJid = result[0]?.jid;
    await session.sendMessage(receiverJid, { text: msg });

    const user = jidToPhone(session.user?.id);
    const message = new Message({
      from: user,
      msg,
      to,
      device_Id: device._id
    })
    await message.save();

    res.status(200).json({ success: true, message: "Message sent successfully" });
  } catch (error) {
    next(error)
  }
}

const deleteDevice = async (req, res, next) => {
  try {
    const { apikey } = req.params;

    const device = await Device.findOneAndDelete({ apikey })
    if (!device) return next(new ErrorHandler("Whatsapp session not found", 404))

    // Logs the device out, stops any reconnect/pairing socket and deletes its session folder.
    const { hadSession, removed } = await logoutAndRemoveSession(apikey);
    if (removed) console.log(`Session folder for client ${apikey} deleted.`);
    // Same as before: the backend is told when a live session is logged out.
    if (hadSession) await sendDisconnectWebhook({ apikey, phone: device.phone, name: device.name });

    res.status(200).json({ success: true, message: "Device deleted successfully" })
  } catch (error) {
    next(error);
  }
}

const getAllDevices = async (req, res, next) => {

  try {

    const devices = await Device.find();
    const connected = devices.filter(device => device.status === 'Connected').length;
    const disconnected = devices.filter(device => device.status === 'Disconnected').length;
    const totalDevices = devices.length;
    res.status(200).json({ success: true, connected, disconnected, totalDevices, devices })

  } catch (error) {
    next(error)
  }
}

const deviceStatus = async (req, res, next) => {
  try {
    const { apikey } = req.query;
    if (!apikey) return next(new ErrorHandler('apikey is required', 400))


    const session = sessions[apikey];
    if (!session) return next(new ErrorHandler("Whatsapp session not found", 404))

    const device = await Device.findOne({ apikey }, 'status')
    if (!device) return next(new ErrorHandler("Whatsapp device session not found", 404))

    res.status(200).json({ success: true, status: device?.status })
  } catch (error) {
    next(error)
  }
}


export const controllers = { getQr, sendMessage, deleteDevice, deviceStatus, getAllDevices }
