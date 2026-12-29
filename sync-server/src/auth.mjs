import crypto from "node:crypto";
import net from "node:net";
import util from "node:util";

import { config } from "./config.mjs";
import { db, now } from "./db.mjs";

const scrypt = util.promisify(crypto.scrypt);

// scrypt parameters: defaults are ~16MB / ~60-100ms per hash on a laptop. Good
// enough for a personal/family deployment, and we rate-limit login attempts on
// top. Override with SYNC_SCRYPT_N / SYNC_SCRYPT_R / SYNC_SCRYPT_P.
export const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, config.scryptKeylen, {
    N: config.scryptN,
    r: config.scryptR,
    p: config.scryptP,
  });
  return `scrypt$${config.scryptN}$${config.scryptR}$${
    config.scryptP
  }$${salt.toString("base64")}$${hash.toString("base64")}`;
};

export const verifyPassword = async (password, stored) => {
  try {
    const [scheme, n, r, p, saltB64, hashB64] = String(stored).split("$");
    if (scheme !== "scrypt") {
      return false;
    }
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(hashB64, "base64");
    const actual = await scrypt(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return (
      actual.length === expected.length &&
      crypto.timingSafeEqual(actual, expected)
    );
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------------------
// session tokens
//
// The cookie carries a random token; the DB stores only its sha256. A leaked
// database therefore does not hand out live sessions.
// ---------------------------------------------------------------------------
const tokenHash = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

export const createSession = (userId, userAgent) => {
  const token = crypto.randomBytes(32).toString("base64url");
  const created = now();
  db.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    tokenHash(token),
    userId,
    created,
    created + config.sessionTtlMs,
    userAgent ? String(userAgent).slice(0, 300) : null,
  );
  return token;
};

export const destroySession = (token) => {
  if (!token) {
    return;
  }
  db.prepare("DELETE FROM sessions WHERE id = ?").run(tokenHash(token));
};

export const destroyOtherSessions = (userId, keepToken) => {
  if (keepToken) {
    return db
      .prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?")
      .run(userId, tokenHash(keepToken)).changes;
  }
  return db
    .prepare("DELETE FROM sessions WHERE user_id = ?")
    .run(userId).changes;
};

export const sessionUser = (token) => {
  if (!token) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT u.id AS id, u.email AS email, u.role AS role,
              s.expires_at AS expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`,
    )
    .get(tokenHash(token));
  if (!row) {
    return null;
  }
  if (row.expires_at <= now()) {
    destroySession(token);
    return null;
  }
  return { id: row.id, email: row.email, role: row.role || "user" };
};

// ---------------------------------------------------------------------------
// cookies
// ---------------------------------------------------------------------------
export const parseCookies = (header = "") => {
  const out = Object.create(null);
  for (const part of String(header).split(";")) {
    const index = part.indexOf("=");
    if (index === -1) {
      continue;
    }
    const key = part.slice(0, index).trim();
    if (key) {
      out[key] = decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return out;
};

export const sessionCookie = (token) =>
  [
    `${config.cookieName}=${token}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${config.cookieSameSite}`,
    `Max-Age=${Math.floor(config.sessionTtlMs / 1000)}`,
    config.cookieSecure ? "Secure" : null,
  ]
    .filter(Boolean)
    .join("; ");

export const clearCookie = () =>
  `${config.cookieName}=; Path=/; HttpOnly; SameSite=${config.cookieSameSite}; Max-Age=0`;

// ---------------------------------------------------------------------------
// naive in-memory rate limiting (single instance by design)
// ---------------------------------------------------------------------------
const buckets = new Map();

export const rateLimit = (key, limit, windowMs) => {
  const at = now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= at) {
    buckets.set(key, { count: 1, resetAt: at + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
};

export const newId = () => crypto.randomUUID();

export const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

/**
 * Client address for audit logs and rate-limit buckets.
 *
 * With `SYNC_TRUST_PROXY=1` the left-most `X-Forwarded-For` (or `X-Real-IP`)
 * entry wins, which is what you want behind nginx. Values that are not an IP
 * are ignored so a spoofed header cannot poison the log.
 */
export const clientIp = (req) => {
  if (config.trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (raw) {
      const first = String(raw).split(",")[0].trim();
      if (net.isIP(first)) {
        return first;
      }
    }
    const real = req.headers["x-real-ip"];
    const realValue = Array.isArray(real) ? real[0] : real;
    if (realValue && net.isIP(String(realValue).trim())) {
      return String(realValue).trim();
    }
  }
  return req.socket.remoteAddress || "unknown";
};
