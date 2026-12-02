const mongoose = require("mongoose");

const CONNECTION_STATES = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

function getDatabaseStatus() {
  const readyState = mongoose.connection.readyState;
  return {
    status: CONNECTION_STATES[readyState] || "unknown",
    isConnected: readyState === 1,
  };
}

async function connectDatabase(uri = process.env.MONGODB_URI) {
  if (!uri) {
    throw new Error("MONGODB_URI is not configured");
  }

  await mongoose.connect(uri);
  return mongoose.connection;
}

module.exports = { connectDatabase, getDatabaseStatus };
