const { manualBlock, unblockUser } = require("../controllers/stats.controller");
const express = require("express");
const adminRouter = express.Router();

adminRouter.post("/block", manualBlock);
adminRouter.post("/unblock", unblockUser);

module.exports = adminRouter;
