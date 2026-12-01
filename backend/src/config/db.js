const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const mongoose = require('mongoose');

const connectDB = async (maxRetries = 3) => {
  // Disable autoIndex in production to prevent blocking connections with remote Atlas clusters
  mongoose.set('autoIndex', false);

  const options = {
    maxPoolSize: 20,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 20000,
    socketTimeoutMS: 45000,
    connectTimeoutMS: 20000,
    heartbeatFrequencyMS: 10000,
    family: 4, // Force IPv4 to prevent 30s IPv6 timeouts
  };

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const conn = await mongoose.connect(process.env.MONGODB_URI, options);
      console.log(`[MongoDB] Connected successfully: ${conn.connection.host}`);
      return conn;
    } catch (error) {
      console.error(`[MongoDB] Connection attempt ${attempt}/${maxRetries} failed: ${error.message}`);
      if (attempt < maxRetries) {
        const delayMs = attempt * 2000;
        console.log(`[MongoDB] Retrying in ${delayMs / 1000}s...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      } else {
        console.error(
          '[MongoDB] All connection attempts failed. If using MongoDB Atlas, verify your internet connection and ensure your current IP (or 0.0.0.0/0) is whitelisted in Atlas Network Access.'
        );
        process.exit(1);
      }
    }
  }
};

module.exports = connectDB;
