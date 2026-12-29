/**
 * End-to-end API test. Spawns the server on a throwaway data dir and exercises
 * the whole surface with fetch(). Run: node test/api.test.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { seedInvite, TEST_INVITE } from "./invite-fixture.mjs";

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-sync-test-"));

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
    SYNC_LOG_REQUESTS: "false",
    // exercise at-rest encryption on every run (TEST_PLAINTEXT=1 disables it)
    SYNC_MASTER_KEY: process.env.TEST_PLAINTEXT === "1" ? "" : "test-master-key",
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

/** minimal cookie jar */
let cookie = "";
const request = async (method, url, body, extraHeaders = {}) => {
  const headers = { ...extraHeaders };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (cookie) {
    headers.Cookie = cookie;
  }
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) {
    const pair = setCookie.split(";")[0];
    cookie = /Max-Age=0/.test(setCookie) ? "" : pair;
  }
  const contentType = res.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await res.json()
    : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body: payload, headers: res.headers };
};

const element = (id, version, versionNonce, extra = {}) => ({
  id,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  version,
  versionNonce,
  isDeleted: false,
  index: "a0",
  ...extra,
});

const run = async () => {
  const health = await waitForHealth();
  console.log(`\n== health == (atRest=${health.atRest})`);
  check("health ok", health.ok === true, health);
  const expectAtRest = process.env.TEST_PLAINTEXT !== "1";
  check("at-rest flag matches config", health.atRest === expectAtRest, health);

  seedInvite(dataDir);

  console.log("\n== auth ==");
  let res = await request("GET", "/auth/me");
  check("me without cookie -> null user", res.status === 200 && res.body.user === null, res.body);

  res = await request("POST", "/auth/register", {
    email: "a@example.com",
    password: "password123",
    invite: TEST_INVITE,
  });
  check("register -> 201", res.status === 201, res.body);
  const userA = res.body?.user;
  check("register returns user", !!userA?.id, res.body);
  check("session cookie set", !!cookie, cookie);

  res = await request("POST", "/auth/register", {
    email: "a@example.com",
    password: "password123",
    invite: TEST_INVITE,
  });
  check("duplicate register -> 409", res.status === 409, res.body);

  res = await request("POST", "/auth/register", {
    email: "bad",
    password: "password123",
    invite: TEST_INVITE,
  });
  check("invalid email -> 400", res.status === 400, res.body);

  res = await request("POST", "/auth/register", {
    email: "b@example.com",
    password: "short",
    invite: TEST_INVITE,
  });
  check("short password -> 400", res.status === 400, res.body);

  res = await request("POST", "/auth/register", {
    email: "c@example.com",
    password: "password123",
  });
  check("register without an invite -> 400", res.status === 400, res.body);

  res = await request("GET", "/auth/me");
  check("me with cookie -> 200", res.status === 200 && res.body.user.id === userA.id, res.body);

  console.log("\n== documents ==");
  res = await request("POST", "/docs", { name: "Mapa mental" });
  check("create doc -> 201", res.status === 201, res.body);
  const docId = res.body?.doc?.id;

  res = await request("GET", "/docs");
  check("list has 1 doc", res.body.docs.length === 1, res.body);

  // first sync: two elements
  res = await request("POST", `/docs/${docId}/sync`, {
    baseRev: 0,
    elements: [element("el1", 1, 111), element("el2", 1, 222)],
    appState: { viewBackgroundColor: "#ffffff", gridSize: null, theme: "dark" },
  });
  check("sync -> 200", res.status === 200, res.body);
  check("sync rev 1", res.body.rev === 1, res.body.rev);
  check("sync returned 2 elements", res.body.elements.length === 2, res.body.elements);
  check(
    "device-only appState dropped",
    res.body.appState.theme === undefined &&
      res.body.appState.viewBackgroundColor === "#ffffff",
    res.body.appState,
  );

  // no-op sync: nothing changed
  res = await request("POST", `/docs/${docId}/sync`, {
    baseRev: 1,
    elements: [element("el1", 1, 111)],
  });
  check("no-op sync keeps rev", res.body.rev === 1 && res.body.unchanged === true, res.body);

  // element update wins
  res = await request("POST", `/docs/${docId}/sync`, {
    baseRev: 1,
    elements: [element("el1", 2, 333, { x: 50 })],
  });
  check("update accepted, rev 2", res.body.rev === 2, res.body.rev);
  check("delta contains only el1", res.body.elements.length === 1, res.body.elements);

  // stale push loses, and the client is told
  res = await request("POST", `/docs/${docId}/sync`, {
    baseRev: 0,
    elements: [element("el1", 1, 111)],
  });
  check("stale push overwritten", res.body.overwritten === 1, res.body.overwritten);
  check(
    "stale push gets winner back",
    res.body.elements.some((el) => el.id === "el1" && el.version === 2),
    res.body.elements,
  );

  // same version, lower nonce wins
  res = await request("POST", `/docs/${docId}/sync`, {
    baseRev: res.body.rev,
    elements: [element("el1", 2, 100, { x: 999 })],
  });
  check("lower nonce wins tie", res.body.elements.some((el) => el.x === 999), res.body.elements);

  console.log("\n== files ==");
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  res = await request("POST", `/docs/${docId}/files`, {
    files: [{ id: "file-1", mimeType: "image/png", dataURL: png }],
  });
  check("upload file saved", res.body.savedFiles?.includes("file-1"), res.body);

  res = await request("POST", `/docs/${docId}/files/get`, { ids: ["file-1", "nope"] });
  check("batch get returns file", res.body.files?.[0]?.id === "file-1", res.body);
  check("batch get reports error", res.body.erroredFiles?.includes("nope"), res.body);
  check(
    "file round-trips bytes",
    res.body.files?.[0]?.dataURL === png,
    res.body.files?.[0]?.dataURL,
  );

  res = await request("GET", `/docs/${docId}/files/file-1`);
  check("raw file served with sandbox CSP", res.headers.get("content-security-policy")?.includes("sandbox"), res.headers.get("content-security-policy"));

  console.log("\n== thumbnail + history ==");
  res = await request("POST", `/docs/${docId}/thumb`, { dataURL: png });
  check("thumb upload", res.status === 200, res.body);
  res = await request("GET", `/docs/${docId}/thumb`);
  check("thumb served", res.status === 200 && res.body.length > 0, res.status);

  res = await request("GET", `/docs/${docId}/revs`);
  const revs = res.body.revs || [];
  check("history recorded", revs.length >= 1, revs);

  if (revs.length) {
    const oldest = revs[revs.length - 1].rev;
    // mutate el1 to a higher version and add a post-snapshot element before restoring
    res = await request("POST", `/docs/${docId}/sync`, {
      baseRev: 0,
      elements: [
        element("el1", 5, 10, { x: 555 }),
        element("el-after-snapshot", 1, 10, { x: 777 }),
      ],
    });
    check("post-snapshot edit accepted", res.status === 200, res.body);

    res = await request("POST", `/docs/${docId}/restore/${oldest}`);
    check("restore -> 200", res.status === 200 && res.body.rev > 0, res.body?.rev);
    const restoredEl1 = (res.body.elements || []).find((el) => el.id === "el1");
    const tombstonedAfter = (res.body.elements || []).find(
      (el) => el.id === "el-after-snapshot",
    );
    check(
      "restored element beats edited version",
      restoredEl1 && restoredEl1.version > 5,
      restoredEl1,
    );
    check(
      "post-snapshot element is tombstoned on restore",
      tombstonedAfter && tombstonedAfter.isDeleted === true,
      tombstonedAfter,
    );
  }

  console.log("\n== rename / search / isolation ==");
  res = await request("PATCH", `/docs/${docId}`, { name: "Renamed board" });
  check("rename ok", res.status === 200 && res.body.doc.name === "Renamed board", res.body);
  res = await request("GET", "/docs?q=renamed");
  check("search finds it", res.body.docs.length === 1, res.body);
  res = await request("GET", "/docs?q=zzz");
  check("search misses", res.body.docs.length === 0, res.body);

  // second user must not see or touch the first user's doc
  const cookieA = cookie;
  cookie = "";
  await request("POST", "/auth/register", {
    email: "c@example.com",
    password: "password123",
    invite: TEST_INVITE,
  });
  res = await request("GET", `/docs/${docId}`);
  check("other user cannot read doc", res.status === 404, res.status);
  res = await request("POST", `/docs/${docId}/sync`, { elements: [] });
  check("other user cannot sync doc", res.status === 404, res.status);
  res = await request("GET", "/docs");
  check("other user sees empty list", res.body.docs.length === 0, res.body);

  // back to user A
  cookie = cookieA;
  res = await request("DELETE", `/docs/${docId}`);
  check("delete own doc", res.status === 200, res.body);
  res = await request("GET", `/docs/${docId}`);
  check("deleted doc gone", res.status === 404, res.status);

  console.log("\n== password change ==");
  const savedCookieA = cookie;
  // create a second session for user A so we can confirm it gets revoked
  res = await request("POST", "/auth/login", {
    email: "a@example.com",
    password: "password123",
  });
  const otherSessionCookie = cookie;
  cookie = "";
  res = await request("POST", "/auth/password", {
    currentPassword: "password123",
    newPassword: "newpassword456",
  });
  check("password change requires auth", res.status === 401, res.status);

  cookie = savedCookieA;
  res = await request("POST", "/auth/password", {
    currentPassword: "wrongpassword",
    newPassword: "newpassword456",
  });
  check("wrong current password -> 401", res.status === 401, res.status);

  res = await request("POST", "/auth/password", {
    currentPassword: "password123",
    newPassword: "short",
  });
  check("weak new password -> 400", res.status === 400, res.status);

  res = await request("POST", "/auth/password", {
    currentPassword: "password123",
    newPassword: "newpassword456",
  });
  check(
    "password change ok and revokes other sessions",
    res.status === 200 && res.body.revokedSessions >= 1,
    res.body,
  );

  // current session remains active
  res = await request("GET", "/auth/me");
  check("current session stays alive", res.body.user?.email === "a@example.com", res.body);

  // other session was revoked
  cookie = otherSessionCookie;
  res = await request("GET", "/auth/me");
  check("other session revoked", res.body.user === null, res.body);

  // old password rejected, new password accepted
  res = await request("POST", "/auth/login", {
    email: "a@example.com",
    password: "password123",
  });
  check("old password rejected", res.status === 401, res.status);
  res = await request("POST", "/auth/login", {
    email: "a@example.com",
    password: "newpassword456",
  });
  check("new password accepted", res.status === 200, res.status);

  console.log("\n== logout ==");
  res = await request("POST", "/auth/logout");
  check("logout ok", res.status === 200, res.body);
  res = await request("GET", "/auth/me");
  check("me after logout is null", res.body.user === null, res.body);

  console.log(
    failures === 0
      ? "\nALL PASSED\n"
      : `\n${failures} CHECK(S) FAILED\n`,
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
