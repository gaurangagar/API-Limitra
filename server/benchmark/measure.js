// Put this file in server/benchmark/ and run:  node benchmark/measure.js
// Needs MongoDB and Redis running, and: npm i --no-save autocannon@7.15.0
const { spawn } = require("child_process");
const os = require("os");
const path = require("path");
const fs = require("fs");
const autocannon = require("autocannon");

const PORTS = [5101, 5102];
const URLS = PORTS.map((p) => `http://127.0.0.1:${p}`);
const SECONDS = Number(process.env.SECONDS) || 20;
const env = {
  ...process.env,
  NO_DB: "false",
  MONGO_URI: process.env.BENCH_MONGO_URI || "mongodb://127.0.0.1:27017/api_limitra_bench",
  REDIS_URL: process.env.BENCH_REDIS_URL || "redis://127.0.0.1:6379/15",
  JWT_SECRET: "benchmark-only-secret",
  ADMIN_EMAIL: `bench${Date.now()}@example.com`,
  FREE_TIER_LIMIT: "100",
  PRO_TIER_LIMIT: "100000000", // high enough that the load test is never rejected
  DEFAULT_WINDOW_SECONDS: "60",
};

const logFile = path.join(__dirname, "server-errors.log");
const log = fs.openSync(logFile, "w");
const servers = PORTS.map((port) =>
  spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...env, PORT: String(port) },
    stdio: ["ignore", "ignore", log],
  }),
);
process.on("exit", () => servers.forEach((s) => s.kill()));

async function waitFor(url) {
  for (let i = 0; i < 60; i++) {
    const health = await fetch(`${url}/api/health`).then((r) => r.json()).catch(() => null);
    if (health?.data?.mongo === "connected" && health.data.redis === "connected") return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server not ready. Are MongoDB and Redis running? See ${logFile}`);
}

async function post(route, body, token) {
  const res = await fetch(URLS[0] + route, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${route} failed: ${res.status} ${JSON.stringify(json)}`);
  return json.data;
}

const median = (runs) => [...runs].sort((a, b) => a.rps - b.rps)[1];

async function main() {
  await Promise.all(URLS.map(waitFor));
  const { token } = await post("/api/auth/register", {
    username: `bench${Date.now()}`, email: env.ADMIN_EMAIL, password: "benchmark-password",
  });
  let n = 0;
  const newKey = async (tier) =>
    (await post("/api/keys/generate", { name: "bench", userId: `bench-${Date.now()}-${n++}`, tier }, token)).key;

  console.log("\n1. ACCURACY: 1000 concurrent requests, one key, 2 servers, limit 100");
  const accuracy = {};
  for (const [route, label] of [["protected", "sliding window"], ["tb", "token bucket"]]) {
    accuracy[label] = [];
    for (let run = 0; run < 3; run++) {
      const key = await newKey("free");
      const codes = await Promise.all(Array.from({ length: 1000 }, (_, i) =>
        fetch(`${URLS[i % 2]}/api/${route}/data`, { headers: { "x-api-key": key } }).then((r) => r.status)));
      const ok = codes.filter((c) => c === 200).length;
      const limited = codes.filter((c) => c === 429).length;
      accuracy[label].push(ok);
      console.log(`   ${label}, run ${run + 1}: allowed ${ok}, rejected ${limited}, other ${1000 - ok - limited}`);
    }
  }

  console.log(`\n2. LOAD: 1 server, 50 connections, ${SECONDS}s per run (this takes a few minutes)`);
  const keys = { "with limiter": await newKey("pro"), "without limiter": await newKey("enterprise") };
  const results = { "with limiter": [], "without limiter": [] };
  for (let run = 0; run < 3; run++) {
    for (const [label, key] of Object.entries(keys)) {
      const r = await autocannon({
        url: `${URLS[0]}/api/tb/data`, connections: 50, duration: SECONDS, headers: { "x-api-key": key },
      });
      const row = { rps: Math.round(r.requests.average), p50: r.latency.p50, p99: r.latency.p99, failed: r.non2xx + r.errors };
      results[label].push(row);
      console.log(`   ${label}, run ${run + 1}:`, JSON.stringify(row));
    }
  }

  const on = median(results["with limiter"]);
  const off = median(results["without limiter"]);
  console.log("\n3. MEDIANS");
  console.table({ "with limiter": on, "without limiter": off });
  console.log(`Machine: ${os.cpus()[0].model}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB, Node ${process.version}`);
  console.log(`Sliding window allowed: ${accuracy["sliding window"].join(", ")} | Token bucket allowed: ${accuracy["token bucket"].join(", ")}`);
  if (on.failed || off.failed) console.log("WARNING: some load requests failed. Do not use these throughput numbers yet.");
}

main().then(() => process.exit(0)).catch((err) => { console.error(err.message); process.exit(1); });