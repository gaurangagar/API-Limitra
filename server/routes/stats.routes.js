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
const { authenticate, authorize } = require("../middlewares/auth.middleware");

const statsRouter = express.Router();

// Public
statsRouter.get("/health", healthCheck);

// Dashboard data
statsRouter.get("/stats", authenticate, authorize("admin"), getStats);
statsRouter.get("/top-users", authenticate, authorize("admin"), getTopUsers);
statsRouter.get(
  "/blocked-users",
  authenticate,
  authorize("admin"),
  getBlockedUsers,
);
statsRouter.get("/alerts", authenticate, authorize("admin"), getAlerts);
statsRouter.get("/logs", authenticate, authorize("admin"), getLogs);

// Export
statsRouter.get("/logs/export", authenticate, authorize("admin"), exportLogs);

module.exports = statsRouter;
