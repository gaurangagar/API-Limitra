const mongoose = require("mongoose");

let isConnected = false;

const connectDB = async () => {
  if (!process.env.MONGODB_URI || process.env.NO_DB === "true") {
    console.log("Running in memory-only mode (no MongoDB)");
    return;
  }

  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 10,
    });
    isConnected = true;
    console.log(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.error("MongoDB connection failed:", error.message);
  }
};

const getMongoStatus = () => isConnected;

module.exports = connectDB;

module.exports.getMongoStatus = getMongoStatus;
