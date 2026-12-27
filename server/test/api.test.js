const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");

const TEST_LIMIT = 20;
const TEST_WINDOW_SECONDS = 60;
const TEST_BLOCK_MINUTES = 10;
const TEST_REDIS_URL =
  process.env.TEST_REDIS_URL || "redis://127.0.0.1:6379/15";

// Configure test environment before loading the app.
// NO_DB is false so redisClient connects to real Redis while MongoDB stays
// unconnected (app.js does not call connectDB), keeping user/key/log stores in memory.
process.env.NO_DB = "false";
process.env.REDIS_URL = TEST_REDIS_URL;
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";
process.env.ADMIN_EMAIL = "admin@test.local";
process.env.ALGORITHM = "sliding-window";
process.env.FREE_TIER_LIMIT = String(TEST_LIMIT);
process.env.PRO_TIER_LIMIT = "100";
process.env.DEFAULT_WINDOW_SECONDS = String(TEST_WINDOW_SECONDS);
process.env.BLOCK_DURATION_MINUTES = String(TEST_BLOCK_MINUTES);

const app = require("../app");
const {
  getClient,
  getConnectionStatus,
} = require("../services/redisClient.service");

const runId = crypto.randomBytes(6).toString("hex");
const createdUserIds = [];

let server;
let baseUrl;
let redis;
let adminToken;
let viewerToken;

async function waitForRedis(client, timeoutMs = 5000) {
  if (client.status === "ready") return;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          `Redis test database at ${TEST_REDIS_URL} is not reachable. Start Redis or set TEST_REDIS_URL.`,
        ),
      );
    }, timeoutMs);

    const onReady = () => {
      cleanup();
      resolve();
    };

    const onError = (err) => {
      cleanup();
      reject(
        new Error(
          `Failed to connect to Redis test database at ${TEST_REDIS_URL}: ${err.message}`,
        ),
      );
    };

    const cleanup = () => {
      clearTimeout(timer);
      client.off("ready", onReady);
      client.off("error", onError);
    };

    client.once("ready", onReady);
    client.once("error", onError);
  });
}

async function request(method, route, { body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function generateKey(label, tier = "free") {
  const userId = `test-${runId}-${label}`;
  createdUserIds.push(userId);
  const res = await request("POST", "/api/keys/generate", {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: `key-${label}`, userId, tier },
  });
  assert.equal(res.status, 201, `generateKey failed: ${res.text}`);
  return { ...res.json.data, userId };
}

async function cleanupRedisKeys(client, userIds) {
  const keys = [];
  for (const id of userIds) {
    keys.push(
      `ratelimit:user:${id}`,
      `ratelimit:ip:${id}:tokens`,
      `ratelimit:ip:${id}:last`,
      `ratelimit:violations:${id}`,
      `ratelimit:blocked:${id}`,
    );
  }
  if (keys.length > 0) {
    await client.del(...keys);
  }
}

before(async () => {
  redis = getClient();
  try {
    await waitForRedis(redis);
  } catch (err) {
    redis.disconnect();
    throw err;
  }

  assert.equal(
    getConnectionStatus(),
    true,
    "Redis connection status must be true so tests never hit the memory fallback",
  );
  assert.equal(await redis.ping(), "PONG");

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const adminReg = await request("POST", "/api/auth/register", {
    body: {
      username: `admin-${runId}`,
      email: process.env.ADMIN_EMAIL,
      password: "test-password-123",
    },
  });
  assert.equal(adminReg.status, 201, `admin register failed: ${adminReg.text}`);
  assert.equal(adminReg.json.data.user.role, "admin");
  adminToken = adminReg.json.data.token;

  const viewerReg = await request("POST", "/api/auth/register", {
    body: {
      username: `viewer-${runId}`,
      email: `viewer-${runId}@test.local`,
      password: "test-password-123",
    },
  });
  assert.equal(
    viewerReg.status,
    201,
    `viewer register failed: ${viewerReg.text}`,
  );
  assert.equal(viewerReg.json.data.user.role, "viewer");
  viewerToken = viewerReg.json.data.token;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (redis && redis.status === "ready") {
    await cleanupRedisKeys(redis, createdUserIds);
    await redis.quit();
  } else if (redis) {
    redis.disconnect();
  }
});

describe("rate limiting with real Redis", () => {
  for (const { name, route, assertRedisState } of [
    {
      name: "sliding window",
      route: "/api/protected/data",
      assertRedisState: async (userId) => {
        const count = await redis.zcard(`ratelimit:user:${userId}`);
        assert.equal(count, TEST_LIMIT);
      },
    },
    {
      name: "token bucket",
      route: "/api/tb/data",
      assertRedisState: async (userId) => {
        const tokens = await redis.get(`ratelimit:ip:${userId}:tokens`);
        assert.notEqual(tokens, null);
      },
    },
  ]) {
    it(`${name} allows exactly the limit under concurrency`, async () => {
      const { key, userId } = await generateKey(
        name.replace(/\s+/g, "-"),
        "free",
      );
      const total = TEST_LIMIT * 4;

      const responses = await Promise.all(
        Array.from({ length: total }, () =>
          request("GET", route, { headers: { "x-api-key": key } }),
        ),
      );

      const allowed = responses.filter((r) => r.status === 200).length;
      const limited = responses.filter((r) => r.status === 429).length;
      const other = responses.length - allowed - limited;

      assert.equal(allowed, TEST_LIMIT, `expected ${TEST_LIMIT} allowed`);
      assert.equal(
        limited,
        total - TEST_LIMIT,
        `expected ${total - TEST_LIMIT} rejected`,
      );
      assert.equal(other, 0, "expected no non-200/429 responses");

      await assertRedisState(userId);
    });
  }

  it("blocks the client on the 5th violation", async () => {
    const { key, userId } = await generateKey("violations", "free");

    // Exhaust the allowed quota first.
    for (let i = 0; i < TEST_LIMIT; i++) {
      const res = await request("GET", "/api/protected/data", {
        headers: { "x-api-key": key },
      });
      assert.equal(res.status, 200, `quota request ${i + 1} should succeed`);
    }

    // Violations 1 through 4 should be rate-limited but not blocked.
    for (let i = 1; i <= 4; i++) {
      const res = await request("GET", "/api/protected/data", {
        headers: { "x-api-key": key },
      });
      assert.equal(res.status, 429);
      assert.equal(
        res.json.blocked,
        false,
        `violation ${i} must not block yet`,
      );
      const blockTTL = await redis.ttl(`ratelimit:blocked:${userId}`);
      assert.ok(blockTTL < 0, `violation ${i} must not create block key`);
    }

    // The 5th violation triggers the block.
    const fifth = await request("GET", "/api/protected/data", {
      headers: { "x-api-key": key },
    });
    assert.equal(fifth.status, 429);
    assert.equal(fifth.json.blocked, true);

    const blockTTL = await redis.ttl(`ratelimit:blocked:${userId}`);
    assert.ok(
      blockTTL > 0 && blockTTL <= TEST_BLOCK_MINUTES * 60,
      `expected positive block TTL, got ${blockTTL}`,
    );
    assert.equal(await redis.exists(`ratelimit:violations:${userId}`), 0);

    // Subsequent requests are rejected immediately as blocked.
    const sixth = await request("GET", "/api/protected/data", {
      headers: { "x-api-key": key },
    });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.json.blocked, true);
    assert.equal(sixth.headers.get("x-ratelimit-limit"), "0");
    assert.equal(sixth.headers.get("x-ratelimit-remaining"), "0");
    assert.ok(Number(sixth.headers.get("retry-after")) > 0);
  });
});

describe("API key authentication", () => {
  it("returns 401 for invalid, hashed, and revoked keys", async () => {
    // Unknown key
    const invalidSW = await request("GET", "/api/protected/data", {
      headers: { "x-api-key": "rg_free_invalidkey0000000000000000" },
    });
    assert.equal(invalidSW.status, 401);

    const invalidTB = await request("GET", "/api/tb/data", {
      headers: { "x-api-key": "rg_free_invalidkey0000000000000000" },
    });
    assert.equal(invalidTB.status, 401);

    // Valid key works before revocation, but its SHA-256 hash does not
    const { id, key } = await generateKey("revoke", "free");
    const keyHash = crypto.createHash("sha256").update(key).digest("hex");

    const hashAttempt = await request("GET", "/api/protected/data", {
      headers: { "x-api-key": keyHash },
    });
    assert.equal(hashAttempt.status, 401);

    const beforeRevoke = await request("GET", "/api/protected/data", {
      headers: { "x-api-key": key },
    });
    assert.equal(beforeRevoke.status, 200);

    // Revoke key
    const revokeRes = await request("DELETE", `/api/keys/${id}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.json.data.active, false);

    // Revoked key returns 401 on both routes
    const afterRevokeSW = await request("GET", "/api/protected/data", {
      headers: { "x-api-key": key },
    });
    assert.equal(afterRevokeSW.status, 401);

    const afterRevokeTB = await request("GET", "/api/tb/data", {
      headers: { "x-api-key": key },
    });
    assert.equal(afterRevokeTB.status, 401);
  });
});

describe("role-based access control", () => {
  const adminRoutes = [
    ["POST", "/api/keys/generate", { name: "x", userId: "u", tier: "free" }],
    ["GET", "/api/keys"],
    ["DELETE", "/api/keys/000000000000000000000000"],
    ["POST", "/api/block", { identifier: "1.2.3.4" }],
    ["POST", "/api/unblock", { identifier: "1.2.3.4" }],
    ["GET", "/api/stats"],
    ["GET", "/api/top-users"],
    ["GET", "/api/blocked-users"],
    ["GET", "/api/alerts"],
    ["GET", "/api/logs"],
    ["GET", "/api/logs/export"],
  ];

  it("allows viewer to access /api/auth/me", async () => {
    const res = await request("GET", "/api/auth/me", {
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.role, "viewer");
  });

  for (const [method, route, body] of adminRoutes) {
    it(`returns 403 for viewer on ${method} ${route}`, async () => {
      const res = await request(method, route, {
        headers: { authorization: `Bearer ${viewerToken}` },
        body,
      });
      assert.equal(res.status, 403, `${method} ${route} returned ${res.status}`);
    });
  }
});
