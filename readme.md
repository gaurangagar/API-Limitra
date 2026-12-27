# api-limitra

A backend that limits how often a client can call an API. It identifies each client by API key or IP address, rejects requests over the limit with `429 Too Many Requests`, and temporarily blocks clients that keep going.

Built with Node.js, Express, Redis, MongoDB and Socket.IO. This repository contains the backend only.

## What it does

- Two rate limiting algorithms, **sliding window** and **token bucket**, each run as a Lua script in Redis so that several server instances can share one limit.
- Three API key tiers. Requests without a key are limited by IP on the free tier.

  | Tier | Default limit per 60 seconds |
  |---|---|
  | Free | 100 |
  | Pro | 1,000 |
  | Enterprise | Unlimited |

- Blocks a client for 10 minutes after 5 rejected requests. The violation counter resets after 5 minutes without a new one.
- API keys are stored as SHA-256 hashes, and the full key is returned when it is generated.
- JWT login with `admin` and `viewer` roles. Management routes and the Socket.IO feed are admin only.
- Request logs, traffic stats, alerts and CSV export. Logs in MongoDB are deleted after 30 days.

## How a request is handled

1. If it carries an `x-api-key` header, the key is looked up. An invalid or revoked key gets `401`.
2. The client is identified by the key's `userId`, or by IP address.
3. A blocked client gets `429` straight away.
4. The tier decides the limit, and Redis runs the algorithm.
5. The response carries `X-RateLimit-*` headers, and the request is logged.

## Getting started

You need Node.js 22 or newer, MongoDB and Redis.

```bash
npm install
cp .env.example .env    # then fill it in
node server.js
```

A minimal `.env`:

```env
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/api_limitra
REDIS_URL=redis://127.0.0.1:6379
JWT_SECRET=use-a-long-random-string
ADMIN_EMAIL=you@example.com
```

Register with the `ADMIN_EMAIL` address to get the admin role. Do this as soon as you deploy, because the email is not verified.

To try it without MongoDB or Redis, set `NO_DB=true`. Everything then lives in memory and is lost on restart.

### Other settings

| Variable | Purpose | Default |
|---|---|---|
| `FREE_TIER_LIMIT`, `PRO_TIER_LIMIT` | Requests per window | 100, 1000 |
| `DEFAULT_WINDOW_SECONDS` | Window length | 60 |
| `BLOCK_DURATION_MINUTES` | Automatic block length | 10 |
| `ALGORITHM` | Algorithm for `/api/protected` (`sliding-window` or `token-bucket`) | `sliding-window` |
| `FRONTEND_URL` | Allowed CORS origin | `http://localhost:5173` |
| `TRUST_PROXY` | Number of reverse proxies in front of the app | 0 |

## API

Admin routes need `Authorization: Bearer <token>`.

| Method and path | Access | Purpose |
|---|---|---|
| `GET /api/health` | Public | Server, Redis and MongoDB status |
| `POST /api/auth/register` | Public | Body: `username`, `email`, `password` |
| `POST /api/auth/login` | Public | Body: `email`, `password` |
| `GET /api/auth/me` | Logged in | Current user |
| `POST /api/keys/generate` | Admin | Body: `name`, `userId`, `tier` |
| `GET /api/keys` | Admin | List keys |
| `DELETE /api/keys/:id` | Admin | Revoke a key |
| `GET /api/stats` | Admin | Traffic summary |
| `GET /api/top-users` | Admin | Most active clients in the last hour |
| `GET /api/blocked-users` | Admin | Current blocks |
| `GET /api/alerts` | Admin | Busy clients in the last 5 minutes |
| `GET /api/logs` | Admin | Paginated request logs |
| `GET /api/logs/export` | Admin | CSV export (`?hours=24`) |
| `POST /api/block` | Admin | Body: `identifier`, optional `duration` in minutes |
| `POST /api/unblock` | Admin | Body: `identifier` |

Register and login share a limit of 10 attempts per 15 minutes per IP.

Sample rate limited routes are available under `/api/protected` (configured algorithm) and `/api/tb` (token bucket): `/data`, `/users` and `/products`.

```bash
curl -i http://localhost:5000/api/tb/data -H "x-api-key: YOUR_KEY"
```

### Live events

Connect with an admin token:

```js
const socket = io("http://localhost:5000", { auth: { token } });
```

Events: `new-request`, `alert`, `stats-update` (every 2 seconds), `user-blocked`, `user-unblocked`.

## Test results

Measured on one laptop (AMD Ryzen 5 7520U, 8 threads, 7 GB RAM, Node 26.13.1), with the load generator, servers and databases all on the same machine. These are local results, not production figures.

**Accuracy:** 1,000 concurrent requests with one key, split across 2 server instances, with a limit of 100.

| Algorithm | Allowed in each of 3 runs |
|---|---|
| Sliding window | 100, 100, 100 |
| Token bucket | 100, 100, 100 |

**Load:** token bucket route, 1 instance, 50 connections, median of 3 runs of 20 seconds.

| Setup | Requests/sec | p50 | p99 | Failed |
|---|---|---|---|---|
| Limit check on (Pro key with a very high limit) | 330 | 143 ms | 293 ms | 0 |
| Limit check skipped (Enterprise key) | 397 | 120 ms | 254 ms | 0 |

Runs varied between 261 and 407 requests/sec. With the limit check on, median throughput was lower in this test.

To run it yourself, with MongoDB and Redis running:

```bash
npm i --no-save autocannon@7.15.0
node benchmark/measure.js
```

## Automated tests

With Redis running:

```bash
npm test
```

The 16 tests cover both algorithms under concurrent requests, blocking on the 5th violation, rejection of invalid and revoked API keys, and role-based access for viewers.

## Known limitations

- If Redis goes down, each instance falls back to its own in-memory sliding window, so the limit is no longer shared.
- The login limit is kept in each instance's memory.