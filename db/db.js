import mongoose from "mongoose";

const connectDb = async () => {
    if (!process.env.DB_URI) throw new Error("DB_URI is not set");

    mongoose.connection.on("disconnected", () => console.log("DB disconnected"));
    mongoose.connection.on("reconnected", () => console.log("DB reconnected"));
    mongoose.connection.on("error", (err) => console.log("DB error:", err.message));

    // Throws on failure, so the server never starts without a database.
    await mongoose.connect(process.env.DB_URI, { serverSelectionTimeoutMS: 10000 });
    console.log(`DB connect successfully (database: ${mongoose.connection.name})`);
};

export default connectDb;
