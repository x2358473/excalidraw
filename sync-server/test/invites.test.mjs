/**
 * Invite-code registration. Spawns the server on a throwaway data dir and
 * exercises the gate end to end: minting, redeeming, single/multi use, expiry,
 * revocation, the "a failed attempt must not burn a use" rules, and the audit
 * trail. Run: node test/invites.test.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const PORT = 3201;
const BASE = `http://127.0.0.1:${PORT}/api`;
const ADMIN_TOKEN = "test-admin-token";
const APP_URL = "https://draw.example.com";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-invite-test-"));

let failures = 0;
const check = (name, condition, detail) => {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` -> ${JSON.stringify(detail)}` : ""}`);
  }
};

const server = spawn(process.execPath, ["src/server.mjs"], {
  cwd: path.join(import.meta.dirname, ".."),
  env: {
    ...process.env,
    SYNC_PORT: String(PORT),
    SYNC_DATA_DIR: dataDir,
    SYNC_ALLOW_REGISTRATION: "true",
    // this suite registers ~15 accounts from one IP on purpose
    SYNC_REGISTER_RATE_LIMIT: "1000",
    SYNC_ADMIN_TOKEN: ADMIN_TOKEN,
    SYNC_PUBLIC_APP_URL: APP_URL,
    SYNC_LOG_REQUESTS: "false",
  },
  stdio: "ignore",
});

const waitForHealth = async () => {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
};

const call = async (method, url, { body, token, cookie } = {}) => {
  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers["x-admin-token"] = token;
  }
  if (cookie) {
    headers.Cookie = cookie;
  }
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = res.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await res.json()
    : null;
  return {
    status: res.status,
    body: payload,
    cookie: (res.headers.get("set-cookie") || "").split(";")[0],
  };
};

const register = (email, password, invite) =>
  call("POST", "/auth/register", { body: { email, password, invite } });
const adminGet = (url) => call("GET", url, { token: ADMIN_TOKEN });
const adminPost = (url, body = {}) =>
  call("POST", url, { body, token: ADMIN_TOKEN });
const adminDelete = (url) => call("DELETE", url, { token: ADMIN_TOKEN });

const newInvite = async (extra = {}) => {
  const res = await adminPost("/admin/invites", extra);
  if (res.status !== 200) {
    throw new Error(`create invite failed: ${JSON.stringify(res.body)}`);
  }
  return res.body.invite;
};

/** the console is a browser; these tests poke the rows directly instead */
const withDb = (fn) => {
  const db = new DatabaseSync(path.join(dataDir, "sync.db"));
  try {
    return fn(db);
  } finally {
    db.close();
  }
};

const inviteRow = (code) =>
  withDb((db) =>
    db.prepare("SELECT * FROM invites WHERE code = ?").get(code),
  );

const CODE_RE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

const run = async () => {
  await waitForHealth();

  console.log("\n== the gate ==");
  let res = await register("noinvite@example.com", "password123");
  check(
    "register without an invite -> 400 invalid_invite",
    res.status === 400 && res.body?.error?.code === "invalid_invite",
    res.body,
  );

  res = await register("junk@example.com", "password123", "ZZZZZZZZZZZZ");
  check(
    "unknown code -> 400 invalid_invite",
    res.status === 400 && res.body?.error?.code === "invalid_invite",
    res.body,
  );

  res = await register("short@example.com", "password123", "NOPE");
  check(
    "malformed code -> 400 invalid_invite",
    res.status === 400 && res.body?.error?.code === "invalid_invite",
    res.body,
  );

  res = await call("GET", "/admin/invites");
  check("listing invites needs a session", res.status === 401, res.body);

  console.log("\n== minting ==");
  const first = await newInvite({ note: "smoke test" });
  check("code matches the printed shape", CODE_RE.test(first.display), first);
  check("code is stored without dashes", !first.code.includes("-"), first);
  check("alias-free alphabet", !/[01OI]/.test(first.code), first.code);
  check(
    "sign-up link carries the code",
    first.link === `${APP_URL}/?invite=${first.display}`,
    first.link,
  );
  check("fresh invite is active", first.status === "active", first.status);
  check("single use by default", first.maxUses === 1 && first.remaining === 1, first);
  check("note is kept", first.note === "smoke test", first.note);

  console.log("\n== redeeming ==");
  // lowercase, no dashes: humans retype codes
  const typed = first.display.toLowerCase().replace(/-/g, "");
  res = await register("first@example.com", "password123", typed);
  check("register with a valid code -> 201", res.status === 201, res.body);
  check("session cookie set", res.cookie.startsWith("excalidraw_sid="), res.cookie);
  const firstUser = res.body?.user;

  res = await register("second@example.com", "password123", first.display);
  check(
    "reusing a single-use code -> 400",
    res.status === 400 && res.body?.error?.code === "invalid_invite",
    res.body,
  );

  let row = inviteRow(first.code);
  check("use was recorded", row.used === 1, row);
  check("last user recorded", row.last_used_by === "first@example.com", row);

  let list = await adminGet("/admin/invites?status=used");
  check(
    "consumed code shows up as used",
    list.body.items.some(
      (item) => item.code === first.code && item.status === "used",
    ),
    list.body,
  );

  console.log("\n== invite users are plain users ==");
  res = await call("POST", "/admin/login", {
    body: { email: "first@example.com", password: "password123" },
  });
  check("a registered account cannot sign into the console", res.status === 401, res.body);

  res = await adminGet("/admin/users?q=first@example.com");
  const registered = res.body.items.find((item) => item.email === "first@example.com");
  check("registered user has role=user", registered?.role === "user", registered);
  check("registered user id round-trips", registered?.id === firstUser?.id, registered);

  console.log("\n== a failed attempt never burns a use ==");
  const weak = await newInvite({ note: "weak password" });
  res = await register("weak@example.com", "short", weak.code);
  check("weak password -> 400", res.status === 400, res.body);
  check("code survives a rejected attempt", inviteRow(weak.code).used === 0, inviteRow(weak.code));
  res = await register("weak@example.com", "password123", weak.code);
  check("same code still works afterwards", res.status === 201, res.body);

  const taken = await newInvite({ note: "email already used" });
  res = await register("first@example.com", "password123", taken.code);
  check("taken email -> 409", res.status === 409, res.body);
  check("code survives a taken email", inviteRow(taken.code).used === 0, inviteRow(taken.code));
  res = await register("fresh@example.com", "password123", taken.code);
  check("same code works for a new email", res.status === 201, res.body);

  console.log("\n== multi-use codes ==");
  const shared = await newInvite({ maxUses: 3, note: "team" });
  const team = [];
  for (let i = 0; i < 3; i++) {
    const r = await register(`team${i}@example.com`, "password123", shared.code);
    team.push(r.status);
  }
  check("three uses accepted", team.every((status) => status === 201), team);
  res = await register("team4@example.com", "password123", shared.code);
  check(
    "fourth use refused",
    res.status === 400 && res.body?.error?.code === "invalid_invite",
    res.body,
  );
  row = inviteRow(shared.code);
  check("usage counter stops at the cap", row.used === 3, row);

  console.log("\n== expiry ==");
  const expiring = await newInvite({ expiresInDays: 1, note: "expires" });
  check("expiry is future-dated", expiring.expiresAt > Date.now(), expiring.expiresAt);
  // backdate the row instead of waiting a day
  withDb((db) =>
    db
      .prepare("UPDATE invites SET expires_at = ? WHERE code = ?")
      .run(Date.now() - 1000, expiring.code),
  );
  res = await register("late@example.com", "password123", expiring.code);
  check(
    "expired code -> 400",
    res.status === 400 && res.body?.error?.code === "invalid_invite",
    res.body,
  );
  list = await adminGet("/admin/invites?status=expired");
  check(
    "expired code is listed as expired",
    list.body.items.some((item) => item.code === expiring.code),
    list.body.items.map((item) => item.status),
  );

  console.log("\n== revocation ==");
  const doomed = await newInvite({ note: "revoke me" });
  res = await adminDelete(`/admin/invites/${doomed.display}`);
  check("revoke -> 200", res.status === 200 && res.body.revoked === true, res.body);
  res = await register("revoked@example.com", "password123", doomed.code);
  check(
    "revoked code -> 400",
    res.status === 400 && res.body?.error?.code === "invalid_invite",
    res.body,
  );
  res = await adminDelete(`/admin/invites/${doomed.display}`);
  check("revoking twice is a no-op", res.status === 200 && res.body.revoked === false, res.body);
  res = await adminDelete("/admin/invites/AAAAAAAAAAAA");
  check("revoking an unknown code -> 404", res.status === 404, res.body);

  console.log("\n== validation ==");
  for (const [label, payload] of [
    ["maxUses 0", { maxUses: 0 }],
    ["maxUses 5000", { maxUses: 5000 }],
    ["expiresInDays -1", { expiresInDays: -1 }],
    ["expiresInDays 4000", { expiresInDays: 4000 }],
  ]) {
    res = await adminPost("/admin/invites", payload);
    check(`${label} -> 400`, res.status === 400, res.body);
  }
  const forever = await newInvite({ expiresInDays: 0 });
  check("no expiry by default", forever.expiresAt === null, forever.expiresAt);

  console.log("\n== master switch still wins ==");
  const gated = await newInvite({ note: "gate test" });
  res = await adminPost("/admin/settings", { allowRegistration: false });
  check("registration closed via console", res.body?.registration === false, res.body);
  res = await register("closed@example.com", "password123", gated.code);
  check(
    "a valid code is refused while registration is closed",
    res.status === 403 && res.body?.error?.code === "registration_closed",
    res.body,
  );
  check("the code was not consumed", inviteRow(gated.code).used === 0, inviteRow(gated.code));
  await adminPost("/admin/settings", { allowRegistration: true });
  res = await register("closed@example.com", "password123", gated.code);
  check("reopening the switch lets it through", res.status === 201, res.body);

  console.log("\n== audit ==");
  res = await adminGet("/admin/audit?action=invite.create");
  check("invite.create is audited", res.body.total >= 8, res.body.total);
  check(
    "detail carries the terms",
    /maxUses/.test(res.body.items[0]?.detail || ""),
    res.body.items[0]?.detail,
  );
  res = await adminGet("/admin/audit?action=invite.revoke");
  check("invite.revoke is audited", res.body.total === 1, res.body.total);
  res = await adminGet("/admin/audit?action=user.register");
  check("user.register is audited", res.body.total >= 1, res.body.total);
  check(
    "register audit names the invite",
    /invite/.test(res.body.items[0]?.detail || ""),
    res.body.items[0]?.detail,
  );

  console.log("\n== overview ==");
  res = await adminGet("/admin/overview");
  check(
    "active invite count is exposed",
    typeof res.body.invites === "number" && res.body.invites >= 1,
    res.body.invites,
  );

  console.log(
    failures === 0 ? "\nall invite checks passed\n" : `\n${failures} invite check(s) failed\n`,
  );
};

try {
  await run();
} catch (error) {
  failures++;
  console.error("test crashed:", error);
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(failures === 0 ? 0 : 1);
}
