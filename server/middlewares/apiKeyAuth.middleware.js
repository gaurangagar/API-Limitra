const { getMongoStatus } = require("../config/db");
const ApiKey = require("../models/apiKey.model");
const { ApiKeyStore } = require("../services/memoryStore.service");
const { hashApiKey } = require("../utils/apiKey");

async function apiKeyAuth(req, res, next) {
  const rawKey = req.headers["x-api-key"];

  if (!rawKey) {
    return next();
  }

  if (typeof rawKey !== "string") {
    return res.status(401).json({
      success: false,
      data: null,
      error: "Invalid or inactive API key",
    });
  }

  const keyHash = hashApiKey(rawKey);

  try {
    let apiKey;

    if (getMongoStatus()) {
      apiKey = await ApiKey.findOne({ keyHash, active: true });
    } else {
      apiKey = await ApiKeyStore.findOne({ keyHash, active: true });
    }

    if (!apiKey) {
      return res.status(401).json({
        success: false,
        data: null,
        error: "Invalid or inactive API key",
      });
    }

    // Attach only the last 4 characters, tier, and userId to the request
    req.apiKey = apiKey.keyLast4;
    req.apiKeyTier = apiKey.tier;
    req.userId = apiKey.userId;

    // Increment usage counter (fire-and-forget)
    if (getMongoStatus()) {
      ApiKey.updateOne(
        { _id: apiKey._id },
        { $inc: { requestCount: 1 } },
      ).catch(() => { });
    } else {
      ApiKeyStore.findByIdAndUpdate(apiKey._id, {
        $inc: { requestCount: 1 },
      }).catch(() => { });
    }

    next();
  } catch (err) {
    console.error("API key auth error:", err.message);
    return res.status(503).json({
      success: false,
      data: null,
      error: "API key verification temporarily unavailable",
    });
  }
}

module.exports = apiKeyAuth;
