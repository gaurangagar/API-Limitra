const { manualBlock, unblockUser } = require("../controllers/stats.controller");
const express = require("express");
const { authenticate, authorize } = require("../middlewares/auth.middleware");
const adminRouter = express.Router();

adminRouter.post("/block", authenticate, authorize("admin"), manualBlock);
adminRouter.post("/unblock", authenticate, authorize("admin"), unblockUser);

module.exports = adminRouter;
