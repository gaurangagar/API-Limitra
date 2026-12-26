const {
  generateKey,
  listKeys,
  revokeKey,
} = require("../controllers/apiKey.controller");
const express = require("express");
const apiKeysRouter = express.Router();

apiKeysRouter.post("/generate", generateKey);
apiKeysRouter.get("/", listKeys);
apiKeysRouter.delete("/:id", revokeKey);

module.exports = apiKeysRouter;
