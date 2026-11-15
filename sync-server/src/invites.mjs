/**
 * Invite codes.
 *
 * This deployment is meant for colleagues, not for the internet, so sign-up is
 * closed to strangers: the only way to get an account is to register with a code
 * an admin handed out. Codes are cheap to mint and cheap to revoke, and they
 * never touch a password — unlike the alternative "admin creates the account and
 * tells you the password", nothing secret has to travel twice.
 *
 * Codes are stored without dashes in upper case, so "abcd-efgh-jklm",
 * "ABCDEFGHJKLM" and "abcd efgh jklm" all resolve to the same row.
 */
import crypto from "node:crypto";

import { config } from "./config.mjs";
import { db, now } from "./db.mjs";

/** no 0/O/1/I: reading a code out loud should not need a second try */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GROUPS = 3;
const GROUP_SIZE = 4;
export const CODE_LENGTH = GROUPS * GROUP_SIZE;
export const MAX_USES_LIMIT = 1000;
export const MAX_EXPIRY_DAYS = 3650;

/** 256 is a multiple of 32, so masking a random byte is unbiased */
export const generateCode = () => {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = "";
  for (const byte of bytes) {
    code += ALPHABET[byte & 31];
  }
  return code;
};

/** "abcd efgh-jklm" -> "ABCDEFGHJKLM" */
export const normalizeCode = (raw) =>
  String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** "ABCD-EFGH-JKLM", purely for display and for copying out of the console */
export const formatCode = (code) => {
  const normalized = normalizeCode(code);
  const groups = [];
  for (let i = 0; i < normalized.length; i += GROUP_SIZE) {
    groups.push(normalized.slice(i, i + GROUP_SIZE));
  }
  return groups.join("-");
};

/**
 * A code is usable while it has uses left, has not expired and was not revoked.
 * `remaining` is what the console shows instead of making humans subtract.
 */
export const statusOf = (row, at = now()) => {
  if (row.revoked_at) {
    return "revoked";
  }
  if (row.used >= row.max_uses) {
    return "used";
  }
  if (row.expires_at && row.expires_at <= at) {
    return "expired";
  }
  return "active";
};

/**
 * The thing humans actually share: `SYNC_PUBLIC_APP_URL` with the code filled in,
 * so a new colleague clicks once instead of typing 12 characters. Empty when the
 * deployment never configured a public URL — the console then shows the code only.
 */
export const linkFor = (raw) => {
  if (!config.publicAppUrl) {
    return "";
  }
  try {
    const url = new URL(config.publicAppUrl);
    url.searchParams.set("invite", formatCode(raw));
    return url.toString();
  } catch {
    return "";
  }
};

const toJSON = (row) => ({
  code: row.code,
  display: formatCode(row.code),
  link: linkFor(row.code),
  note: row.note || "",
  maxUses: row.max_uses,
  used: row.used,
  remaining: Math.max(row.max_uses - row.used, 0),
  status: statusOf(row),
  createdBy: row.created_by || "",
  createdAt: row.created_at,
  expiresAt: row.expires_at || null,
  revokedAt: row.revoked_at || null,
  lastUsedAt: row.last_used_at || null,
  lastUsedBy: row.last_used_by || null,
});

/**
 * Mint a code. `maxUses` > 1 is handy for "the whole team gets this one link",
 * `expiresInDays` empty means "no expiry" (the code dies when it is used up or
 * revoked).
 */
export const createInvite = ({ note, maxUses, expiresInDays, createdBy } = {}) => {
  const uses = Number(maxUses ?? 1);
  if (!Number.isInteger(uses) || uses < 1 || uses > MAX_USES_LIMIT) {
    return { ok: false, reason: "invalid maxUses" };
  }

  const days = Number(expiresInDays ?? 0);
  if (!Number.isInteger(days) || days < 0 || days > MAX_EXPIRY_DAYS) {
    return { ok: false, reason: "invalid expiresInDays" };
  }

  const expiresAt = days > 0 ? now() + days * 86_400_000 : null;
  const insert = db.prepare(
    `INSERT INTO invites (code, note, max_uses, used, created_by, created_at, expires_at)
     VALUES (?, ?, ?, 0, ?, ?, ?)`,
  );

  // 60 bits of entropy makes a collision a non-event, but a retry loop costs
  // nothing and turns "impossible" into "impossible and handled".
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    try {
      insert.run(
        code,
        String(note || "").slice(0, 200) || null,
        uses,
        createdBy ? String(createdBy) : null,
        now(),
        expiresAt,
      );
      return {
        ok: true,
        invite: toJSON(db.prepare("SELECT * FROM invites WHERE code = ?").get(code)),
      };
    } catch (error) {
      if (!/UNIQUE|PRIMARY KEY/i.test(String(error?.message || ""))) {
        throw error;
      }
    }
  }
  return { ok: false, reason: "could not allocate a code" };
};

/** the row for a code that may still be redeemed, or null */
export const findUsable = (raw) => {
  const code = normalizeCode(raw);
  if (code.length !== CODE_LENGTH) {
    return null;
  }
  const row = db.prepare("SELECT * FROM invites WHERE code = ?").get(code);
  if (!row || statusOf(row) !== "active") {
    return null;
  }
  return row;
};

/**
 * Burn one use, atomically: the WHERE clause re-checks every condition, so two
 * concurrent registrations cannot both take the last use. Returns false when the
 * code was consumed/revoked/expired in the meantime.
 */
export const consume = (raw, email) => {
  const at = now();
  return (
    db
      .prepare(
        `UPDATE invites
            SET used = used + 1, last_used_at = ?, last_used_by = ?
          WHERE code = ?
            AND revoked_at IS NULL
            AND (expires_at IS NULL OR expires_at > ?)
            AND used < max_uses`,
      )
      .run(at, String(email || ""), normalizeCode(raw), at).changes > 0
  );
};

export const revokeInvite = (raw) => {
  const code = normalizeCode(raw);
  const row = db.prepare("SELECT code, revoked_at FROM invites WHERE code = ?").get(code);
  if (!row) {
    return { ok: false, reason: "no such invite" };
  }
  if (row.revoked_at) {
    // revoking twice is a no-op, not an error: the console may have a stale row
    return { ok: true, revoked: false };
  }
  db.prepare("UPDATE invites SET revoked_at = ? WHERE code = ?").run(now(), code);
  return { ok: true, revoked: true };
};

export const listInvites = (url) => {
  const size = Math.min(
    Math.max(Number.parseInt(url.searchParams.get("size"), 10) || 25, 1),
    config.adminPageSizeMax,
  );
  const page = Math.max(Number.parseInt(url.searchParams.get("page"), 10) || 1, 1);
  const status = String(url.searchParams.get("status") || "").trim();
  const at = now();

  const counted = `
    SELECT code, note, max_uses, used, created_by, created_at, expires_at,
           revoked_at, last_used_at, last_used_by,
           CASE
             WHEN revoked_at IS NOT NULL THEN 'revoked'
             WHEN used >= max_uses THEN 'used'
             WHEN expires_at IS NOT NULL AND expires_at <= ? THEN 'expired'
             ELSE 'active'
           END AS status
      FROM invites`;

  const total = db
    .prepare(`SELECT COUNT(*) AS n FROM (${counted}) WHERE (? = '' OR status = ?)`)
    .get(at, status, status).n;

  const items = db
    .prepare(
      `SELECT * FROM (${counted})
        WHERE (? = '' OR status = ?)
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?`,
    )
    .all(at, status, status, size, (page - 1) * size);

  return { items: items.map(toJSON), total, page, size };
};

/** how many codes are still redeemable — used by the overview card */
export const countActive = () =>
  db
    .prepare(
      `SELECT COUNT(*) AS n FROM invites
        WHERE revoked_at IS NULL AND used < max_uses
          AND (expires_at IS NULL OR expires_at > ?)`,
    )
    .get(now()).n;
