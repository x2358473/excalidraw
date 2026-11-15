/**
 * Registration is invite-only, and the console is the only UI that mints
 * codes. Tests seed one row directly instead of driving the console. Call this
 * once the server is healthy (it creates the schema while booting) and before
 * the first /auth/register request.
 */
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const TEST_INVITE = "TESTTESTTEST";

export const seedInvite = (
  dataDir,
  { code = TEST_INVITE, maxUses = 100 } = {},
) => {
  const db = new DatabaseSync(path.join(dataDir, "sync.db"));
  try {
    db.prepare(
      "INSERT INTO invites (code, note, max_uses, used, created_by, created_at) " +
        "VALUES (?, 'test fixture', ?, 0, 'test', ?) " +
        "ON CONFLICT(code) DO UPDATE SET max_uses = excluded.max_uses, used = 0, " +
        "expires_at = NULL, revoked_at = NULL",
    ).run(code, maxUses, Date.now());
  } finally {
    db.close();
  }
  return code;
};
