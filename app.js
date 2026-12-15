import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import whatRoute from "./routes/whatsapp.route.js"
import errorMiddleware from "./middleware/error.middleware.js";

dotenv.config()
const app = express();


app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
app.use(cors())
app.use('/whatsapp/api', whatRoute)
app.use(errorMiddleware)

export default app;
