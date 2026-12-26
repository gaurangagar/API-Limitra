const {
  generateKey,
  listKeys,
  revokeKey,
} = require("../controllers/apiKey.controller");
const express = require("express");
const { authenticate, authorize } = require("../middlewares/auth.middleware");
const apiKeysRouter = express.Router();

apiKeysRouter.post("/generate", authenticate, authorize("admin"), generateKey);
apiKeysRouter.get("/", authenticate, authorize("admin"), listKeys);
apiKeysRouter.delete("/:id", authenticate, authorize("admin"), revokeKey);

module.exports = apiKeysRouter;
