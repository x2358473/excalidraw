import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const env = process.env;

/**
 * Number env var with a default. Anything non-finite falls back, so a typo in
 * `-e SYNC_PORT=abc` never yields NaN inside the server.
 */
const num = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const bool = (value, fallback = false) =>
  value === undefined || value === "" ? fallback : /^(1|true|yes|on)$/i.test(value);
const list = (value, fallback) =>
  (value === undefined || value === "" ? fallback : String(value))
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
const minutes = (value, fallback) => num(value, fallback) * 60_000;

const cookieSameSite = (() => {
  const value = String(env.SYNC_COOKIE_SAMESITE || "Lax").trim().toLowerCase();
  if (value === "strict") {
    return "Strict";
  }
  if (value === "none") {
    return "None";
  }
  return "Lax";
})();

export const config = {
  port: num(env.SYNC_PORT, 3002),
  host: env.SYNC_HOST || "127.0.0.1",
  dataDir: path.resolve(
    env.SYNC_DATA_DIR || path.join(__dirname, "..", "data"),
  ),

  /**
   * When set, element payloads, image bytes and version snapshots are encrypted
   * at rest with AES-256-GCM using this key (any string, hashed to 32 bytes).
   * Protects against a stolen .db file / backup. The admin can still read
   * everything because the key lives in the environment.
   */
  masterKey: env.SYNC_MASTER_KEY || "",

  // ---- cookies / sessions ---------------------------------------------------
  cookieName: env.SYNC_COOKIE_NAME || "excalidraw_sid",
  cookieSameSite,
  cookieSecure: bool(env.SYNC_COOKIE_SECURE, false),
  sessionTtlMs: num(env.SYNC_SESSION_TTL_DAYS, 30) * 24 * 60 * 60 * 1000,

  // ---- request handling -----------------------------------------------------
  maxBodyBytes: num(env.SYNC_MAX_BODY_MB, 16) * 1024 * 1024,
  /**
   * Per-image cap. The browser enforces its own 4 MiB limit
   * (`FILE_UPLOAD_MAX_BYTES`), so raising this is only useful together with a
   * frontend rebuild that bumps the same constant.
   */
  maxFileBytes: num(env.SYNC_MAX_FILE_MB, 4) * 1024 * 1024,
  /** allow cross-origin dev front-end (e.g. http://localhost:3001) */
  corsOrigin: env.SYNC_CORS_ORIGIN || "",
  /** set to "false"/"0" to close sign-ups after creating your accounts */
  allowRegistration: bool(env.SYNC_ALLOW_REGISTRATION, true),
  logRequests: bool(env.SYNC_LOG_REQUESTS, false),
  /**
   * Behind a reverse proxy, `req.socket.remoteAddress` is the proxy itself.
   * Turn this on to believe `X-Forwarded-For` / `X-Real-IP` (the left-most
   * address) for audit logs and rate-limit buckets.
   */
  trustProxy: bool(env.SYNC_TRUST_PROXY, false),

  // ---- login / register rate limits (in-memory, per IP) ---------------------
  loginRateLimit: num(env.SYNC_LOGIN_RATE_LIMIT, 20),
  loginRateWindowMs: minutes(env.SYNC_LOGIN_RATE_WINDOW_MINUTES, 5),
  registerRateLimit: num(env.SYNC_REGISTER_RATE_LIMIT, 10),
  registerRateWindowMs: minutes(env.SYNC_REGISTER_RATE_WINDOW_MINUTES, 10),

  // ---- password hashing (scrypt) -------------------------------------------
  // Stored hashes carry their own parameters, so changing these only affects
  // passwords hashed from now on — existing accounts keep working.
  scryptN: num(env.SYNC_SCRYPT_N, 16384),
  scryptR: num(env.SYNC_SCRYPT_R, 8),
  scryptP: num(env.SYNC_SCRYPT_P, 1),
  scryptKeylen: num(env.SYNC_SCRYPT_KEYLEN, 32),

  // ---- admin console --------------------------------------------------------
  /** break-glass token; unset means "no token login" (account login still works) */
  adminToken: env.SYNC_ADMIN_TOKEN || "",
  adminCookieName: env.SYNC_ADMIN_COOKIE_NAME || "excalidraw_admin",
  adminSessionMs: num(env.SYNC_ADMIN_SESSION_HOURS, 12) * 60 * 60 * 1000,
  adminLoginRateLimit: num(env.SYNC_ADMIN_LOGIN_RATE_LIMIT, 10),
  adminLoginRateWindowMs: minutes(env.SYNC_ADMIN_LOGIN_RATE_WINDOW_MINUTES, 10),
  adminPageSizeMax: num(env.SYNC_ADMIN_PAGE_SIZE_MAX, 200),
  /** public URL of the web app, only used to build "open document" links */
  publicAppUrl: env.SYNC_PUBLIC_APP_URL || "",

  // ---- storage --------------------------------------------------------------
  sqliteSynchronous: (env.SYNC_SQLITE_SYNCHRONOUS || "FULL").toUpperCase(),

  /**
   * Optional directory holding the built web app (`excalidraw-app/build`). When
   * set, this process serves the app itself, so a single container is the whole
   * product — no nginx inside, the reverse proxy in front just forwards.
   */
  webDir: env.SYNC_WEB_DIR ? path.resolve(env.SYNC_WEB_DIR) : "",

  /** how many full snapshots to keep per document */
  maxRevs: num(env.SYNC_MAX_REVS, 10),
  /** a history snapshot is written every Nth revision (must be >= 1) */
  snapshotEvery: Math.max(1, num(env.SYNC_SNAPSHOT_EVERY, 5)),
  /** deleted elements are kept this long so offline clients can't resurrect them */
  deletedElementTtlMs: num(env.SYNC_DELETED_ELEMENT_TTL_DAYS, 7) * 86400_000,

  /**
   * appState keys that are document-scoped and therefore worth syncing. Anything
   * outside this list stays local to each device.
   */
  appStateKeys: list(env.SYNC_APP_STATE_KEYS, "viewBackgroundColor,gridSize"),
};

export const atRestEnabled = () => config.masterKey.length > 0;
