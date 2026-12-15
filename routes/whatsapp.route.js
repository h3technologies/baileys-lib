import express from 'express';
import { controllers } from '../controllers/whatsapp.controller.js';
import authorizedUser from '../middleware/authorized.middleware.js';

const route = express.Router();
export default route;


route.get('/get-qr/:apikey', controllers.getQr);
route.post('/send-message', controllers.sendMessage);
route.delete('/delete-device/:apikey', controllers.deleteDevice);
route.get('/get-device-status', controllers.deviceStatus);
route.get('/get-all-devices', authorizedUser, controllers.getAllDevices);

