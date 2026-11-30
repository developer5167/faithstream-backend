const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");

const app = express();
// Trust reverse proxy configuration:
// - In PRODUCTION: set TRUSTED_PROXY_IP in .env to your nginx/load balancer IP address.
//   This means ONLY that specific machine is trusted to provide the real client IP via
//   X-Forwarded-For — preventing attackers from spoofing it to bypass rate limiting.
// - In DEVELOPMENT: falls back to `1` (trust first hop) so ngrok/local proxies work.
const trustedProxy = process.env.TRUSTED_PROXY_IP || 1;
app.set('trust proxy', trustedProxy);

// Browser origins allowed to call the API (CORS) and to send cookie-authenticated
// writes (CSRF). Production sites by default; CORS_ORIGINS overrides (staging).
const ALLOWED_ORIGINS = require("./config/appEnv").allowedOrigins();
app.use(
  cors({
    origin: ALLOWED_ORIGINS,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
    exposedHeaders: ["X-Request-Id"],  // so the web apps can show it in error reports
    credentials: true,          // Required: allows browser to send/receive cookies cross-origin
    optionsSuccessStatus: 204,
  }),
);

/* -------------------- OBSERVABILITY -------------------- */
// Request logger — logs every API call. Placed FIRST so webhooks are properly logged.
// Request id (X-Request-Id) first, so every log line of the request carries it.
app.use(require("./config/requestContext").middleware);
const requestLogger = require("./middlewares/requestLogger");
app.use(requestLogger);

/* -------------------- WEBHOOK (must be before express.json!) -------------------- */

// The API is served at /api/v1 and, for installed app builds, at /api.
// /api/v1 comes first in each list so it wins over the /api prefix.
const API_PREFIXES = ["/api/v1", "/api"];

// 💳 Webhook — registered FIRST so express.json() never touches this body
// express.raw() captures the raw Buffer needed for HMAC signature verification
app.use(
  API_PREFIXES.map((p) => `${p}/subscriptions/webhook`),
  express.raw({ type: "*/*" }),       // capture any content-type as raw Buffer
  require("./routes/subscription.webhook.routes"),
);

/* -------------------- GLOBAL MIDDLEWARE -------------------- */

// Security headers
app.use(helmet());

// Cookie parser — required to read HttpOnly cookies in middleware
app.use(cookieParser());

// Cookie-authenticated writes must come from our own sites
app.use(require("./middlewares/csrf.middleware")(ALLOWED_ORIGINS));

// Default JSON parser with size limit (registered AFTER webhook route)
app.use(express.json({ limit: '1mb' }));

/* -------------------- METRICS -------------------- */

// Prometheus scrape endpoint, outside the API (no CORS, no rate limit),
// only with Authorization: Bearer $METRICS_TOKEN.
app.use("/metrics", require("./routes/metrics.routes"));

/* -------------------- ROUTES -------------------- */

// All routes and their rate limiters: src/routes/index.js.
// One mount with both prefixes, so a request runs through the router once.
app.use(API_PREFIXES, require("./routes").buildApiRouter());

/* -------------------- ERROR HANDLER -------------------- */

const { sendError } = require("./utils/errors");

// Anything thrown or rejected in a route ends up here (Express 5 forwards
// rejected promises). Known errors keep their status and message; unknown
// ones are logged with the stack and the client gets a generic 500.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  sendError(res, err, req);
});

module.exports = app;
