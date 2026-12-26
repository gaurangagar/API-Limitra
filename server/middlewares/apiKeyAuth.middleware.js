const { getMongoStatus } = require("../config/db");
const apiKey = require("../models/apiKey.model");
const { ApiKeyStore } = require("../services/memoryStore.service");

async function apiKeyAuth(req, res, next) {
  const key = req.headers["x-api-key"];

  if (!key) {
    return next();
  }

  try {
    let apiKey;

    if (getMongoStatus()) {
      apiKey = await ApiKey.findOne({ key, active: true });
    } else {
      apiKey = await ApiKeyStore.findOne({ key, active: true });
    }

    if (!apiKey) {
      return res.status(401).json({
        success: false,
        data: null,
        error: "Invalid or inactive API key",
      });
    }

    // Attach tier and userId to the request
    req.apiKey = apiKey.key;
    req.apiKeyTier = apiKey.tier;
    req.userId = apiKey.userId;

    // Increment usage counter (fire-and-forget)
    if (getMongoStatus()) {
      ApiKey.updateOne(
        { _id: apiKey._id },
        { $inc: { requestCount: 1 } },
      ).catch(() => {});
    } else {
      ApiKeyStore.findByIdAndUpdate(apiKey._id, {
        $inc: { requestCount: 1 },
      }).catch(() => {});
    }

    next();
  } catch (err) {
    // On DB failure, allow request with default limits
    console.error("API key auth error:", err.message);
    next();
  }
}

module.exports = apiKeyAuth;
