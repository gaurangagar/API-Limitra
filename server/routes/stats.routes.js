const {
  getStats,
  getTopUsers,
  getBlockedUsers,
  healthCheck,
  getLogs,
  exportLogs,
  getAlerts,
} = require("../controllers/stats.controller");

const express = require("express");

const statsRouter = express.Router();

// Public
statsRouter.get("/health", healthCheck);

// Dashboard data
statsRouter.get("/stats", getStats);
statsRouter.get("/top-users", getTopUsers);
statsRouter.get("/blocked-users", getBlockedUsers);
statsRouter.get("/alerts", getAlerts);
statsRouter.get("/logs", getLogs);

// Export
statsRouter.get("/logs/export", exportLogs);

module.exports = statsRouter;
