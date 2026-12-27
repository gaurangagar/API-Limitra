const express = require("express");
const dotenv = require("dotenv");
const morgan = require("morgan");
const helmet = require("helmet");
const cors = require("cors");

const connectDB = require("./config/db");

const { getClient } = require("./services/redisClient.service");
const { createRateLimiter } = require("./middlewares/rateLimiter.middleware");
const apiKeyAuth = require("./middlewares/apiKeyAuth.middleware");
const { getMongoStatus } = require("./config/db");
const { countBlocked } = require("./controllers/stats.controller");

// Load environment variables from the .env file.
dotenv.config();

// Import all application routes.
const adminRouter = require("./routes/admin.routes");
const apiKeyRouter = require("./routes/apiKeys.routes");
const protectedRouter = require("./routes/protected.routes");
const statsRouter = require("./routes/stats.routes");
const usersRouter = require("./routes/users.routes");

// Create the Express application instance.
const app = express();

// Configure proxy handling for deployments behind a reverse proxy.
app.set("trust proxy", Number(process.env.TRUST_PROXY) || 0);

// Configure the default rate-limiting settings.
const algorithm = process.env.ALGORITHM || "sliding-window";
const defaultWindow = parseInt(process.env.DEFAULT_WINDOW_SECONDS, 10) || 60;

// Configure CORS before registering routes so browsers can access the API.
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
  }),
);

// Register security, logging, and request-parsing middleware.
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(morgan("dev"));
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);

// Apply API key authentication to API endpoints.
app.use("/api", apiKeyAuth);

// Apply the configured rate limiter to protected API endpoints.
app.use(
  "/api/protected",
  createRateLimiter({
    algorithm,
    windowSec: defaultWindow,
  }),
);

// Apply token-bucket rate limiting to the token-bucket endpoints.
app.use(
  "/api/tb",
  createRateLimiter({
    algorithm: "token-bucket",
    windowSec: defaultWindow,
  }),
);

// Provide basic information about the API and its available endpoints.
app.get("/", (req, res) => {
  res.json({
    success: true,
    data: {
      name: "api-limitra API",
      version: "1.0.0",
      description: "Distributed API Rate Limiter",
      endpoints: {
        health: "GET /api/health",
        stats: "GET /api/stats",
        topUsers: "GET /api/top-users",
        blockedUsers: "GET /api/blocked-users",
        alerts: "GET /api/alerts",
        logs: "GET /api/logs",
        block: "POST /api/block",
        unblock: "POST /api/unblock",
        exportLogs: "GET /api/logs/export",
        auth: "POST /api/auth/login | /api/auth/register",
        generateKey: "POST /api/keys/generate",
        listKeys: "GET /api/keys",
        revokeKey: "DELETE /api/keys/:id",
        protectedSW: "GET /api/protected/* (sliding-window)",
        protectedTB: "GET /api/tb/* (token-bucket)",
      },
    },
    error: null,
  });
});

// Register application routes.
app.use("/api", statsRouter);
app.use("/api", adminRouter);
app.use("/api/auth", usersRouter);
app.use("/api/keys", apiKeyRouter);
app.use("/api/protected", protectedRouter);
app.use("/api/tb", protectedRouter);

// Broadcast aggregated statistics to connected dashboard clients every two seconds.
const statsInterval = setInterval(async () => {
  const io = app.get("io");

  // Skip the database queries when Socket.IO has no connected clients.
  if (!io || io.engine.clientsCount === 0) {
    return;
  }

  try {
    // Select MongoDB or in-memory request storage based on database availability.
    const LogStore = getMongoStatus()
      ? require("./models/requestLog.model")
      : require("./services/memoryStore.service").RequestLogStore;

    const now = new Date();
    const oneMinuteAgo = new Date(now.getTime() - 60_000);
    const oneHourAgo = new Date(now.getTime() - 3_600_000);

    // Fetch request counts, unique active IP addresses, and average latency concurrently.
    const [rpm, rph, activeIPs, avgLatencyResult] = await Promise.all([
      LogStore.countDocuments({
        timestamp: { $gte: oneMinuteAgo },
      }),
      LogStore.countDocuments({
        timestamp: { $gte: oneHourAgo },
      }),
      LogStore.distinct("ip", {
        timestamp: { $gte: oneHourAgo },
      }),
      LogStore.aggregate([
        { $match: { timestamp: { $gte: oneHourAgo } } },
        { $group: { _id: null, avgLatency: { $avg: "$latency" } } },
      ]),
    ]);

    const avgLatency =
      avgLatencyResult.length > 0
        ? Math.round(avgLatencyResult[0].avgLatency || 0)
        : 0;

    // Retrieve the current number of blocked users.
    const blocked = await countBlocked();

    // Send the latest statistics to all connected dashboard clients.
    io.emit("stats-update", {
      rpm,
      rph,
      blocked,
      activeUsers: activeIPs.length,
      avgLatency,
    });
  } catch (err) {
    // Prevent a failed statistics query from affecting the API server.
    console.error("Stats broadcast error:", err.message);
  }
}, 2000);

// Allow the Node.js process to exit naturally when no other work remains.
statsInterval.unref();

// Return a consistent response for requests to unknown routes.
app.use((req, res) => {
  res.status(404).json({
    success: false,
    data: null,
    error: "Route not found",
  });
});

// Handle errors passed through Express middleware and route handlers.
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode;

  if (err.type === "entity.too.large" || status === 413) {
    return res.status(413).json({
      success: false,
      data: null,
      error: "Request body too large",
    });
  }

  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({
      success: false,
      data: null,
      error:
        err.expose !== false && err.message ? err.message : "Bad request",
    });
  }

  console.error("Unhandled error:", err);

  res.status(500).json({
    success: false,
    data: null,
    error: "Internal server error",
    ...(process.env.NODE_ENV === "development" && {
      message: err.message,
    }),
  });
});

// Export the configured Express application for the HTTP server.
module.exports = app;
