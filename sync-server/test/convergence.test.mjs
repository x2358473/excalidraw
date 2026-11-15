/**
 * Two-device convergence test.
 *
 * Emulates the exact push/pull algorithm `SyncClient` uses (diff by
 * version:nonce, send deltas since `rev`) with two independent cookie jars, and
 * asserts both devices end up with the same document — including the
 * "concurrent edit" and "delete must not resurrect" cases.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { seedInvite, TEST_INVITE } from "./invite-fixture.mjs";

const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-sync-conv-"));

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
    SYNC_MASTER_KEY: "conv-key",
  },
  stdio: "ignore",
});

const waitForHealth = async () => {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) {
        return;
      }
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
};

/** mirrors SyncClient */
class Device {
  constructor(name) {
    this.name = name;
    this.cookie = "";
    this.rev = 0;
    this.synced = new Map();
    this.elements = new Map();
  }

  async call(method, url, body) {
    const headers = {};
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (this.cookie) {
      headers.Cookie = this.cookie;
    }
    const res = await fetch(`${BASE}${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      this.cookie = setCookie.split(";")[0];
    }
    const json = await res.json();
    if (!res.ok) {
      throw new Error(`${this.name} ${method} ${url} -> ${res.status} ${JSON.stringify(json)}`);
    }
    return json;
  }

  key(element) {
    return `${element.version}:${element.versionNonce}`;
  }

  async login(email, password) {
    await this.call("POST", "/auth/login", { email, password });
  }

  async pull() {
    const remote = await this.call("GET", `/docs/${this.docId}`);
    this.rev = remote.doc.rev;
    this.synced.clear();
    this.elements.clear();
    for (const element of remote.elements) {
      this.synced.set(element.id, this.key(element));
      this.elements.set(element.id, element);
    }
    return remote;
  }

  /** returns {rev, elements:[], overwritten} */
  async push() {
    const changed = [];
    this.synced.forEach((key, id) => {
      const element = this.elements.get(id);
      if (element && key !== this.key(element)) {
        changed.push(element);
      }
    });
    // elements that exist locally but were never synced
    for (const [id, element] of this.elements) {
      if (!this.synced.has(id)) {
        changed.push(element);
      }
    }
    if (!changed.length) {
      return null;
    }
    const result = await this.call("POST", `/docs/${this.docId}/sync`, {
      baseRev: this.rev,
      elements: changed,
    });
    this.rev = result.rev;
    for (const element of changed) {
      this.synced.set(element.id, this.key(element));
    }
    for (const element of result.elements) {
      this.synced.set(element.id, this.key(element));
      this.elements.set(element.id, element);
    }
    return result;
  }

  async pullDelta() {
    const remote = await this.call("GET", `/docs/${this.docId}?since=${this.rev}`);
    this.rev = remote.doc.rev;
    for (const element of remote.elements) {
      this.synced.set(element.id, this.key(element));
      this.elements.set(element.id, element);
    }
    return remote;
  }

  edit(id, version, versionNonce, extra = {}) {
    const previous = this.elements.get(id) || {
      id,
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      isDeleted: false,
      index: "a0",
    };
    this.elements.set(id, { ...previous, version, versionNonce, ...extra });
  }
}

const run = async () => {
  await waitForHealth();

  const setup = new Device("setup");
  seedInvite(dataDir);
  await setup.call("POST", "/auth/register", {
    email: "dev@example.com",
    password: "password123",
    invite: TEST_INVITE,
  });
  const { doc } = await setup.call("POST", "/docs", { name: "共享画板" });
  const docId = doc.id;

  const A = new Device("A");
  const B = new Device("B");
  await A.login("dev@example.com", "password123");
  await B.login("dev@example.com", "password123");
  A.docId = docId;
  B.docId = docId;

  console.log("\n== initial state ==");
  await A.pull();
  await B.pull();
  check("both start at rev 0", A.rev === 0 && B.rev === 0, { A: A.rev, B: B.rev });

  console.log("\n== device A creates content ==");
  A.edit("el1", 1, 111, { x: 10 });
  A.edit("el2", 1, 222, { x: 20 });
  const pushA = await A.push();
  check("A push accepted 2 elements", pushA && pushA.rev === 1, pushA && pushA.rev);

  const deltaB = await B.pullDelta();
  check("B receives 2 elements", deltaB.elements.length === 2, deltaB.elements.length);
  check("B has same scene", B.elements.size === 2, B.elements.size);

  console.log("\n== concurrent edit of the same element ==");
  A.edit("el1", 2, 100, { x: 100 }); // lower nonce => wins
  B.edit("el1", 2, 999, { x: 999 }); // same version, higher nonce => loses
  const resA = await A.push();
  check("A push ok", resA && resA.rev > 1, resA && resA.rev);
  const resB = await B.push();
  check("B push loses the tie", resB && resB.overwritten === 1, resB && resB.overwritten);
  check(
    "B was handed the winner",
    B.elements.get("el1").x === 100,
    B.elements.get("el1"),
  );

  await A.pullDelta();
  check(
    "A never lost its edit",
    A.elements.get("el1").x === 100,
    A.elements.get("el1"),
  );

  console.log("\n== deletion must not resurrect ==");
  B.edit("el2", 2, 500, { isDeleted: true });
  const delRes = await B.push();
  check("delete accepted", delRes && delRes.overwritten === 0, delRes && delRes.overwritten);

  const deltaA = await A.pullDelta();
  check(
    "A sees the tombstone",
    deltaA.elements.some((element) => element.id === "el2" && element.isDeleted),
    deltaA.elements,
  );

  console.log("\n== a week-old offline client cannot resurrect it ==");
  // emulate a device that still holds el2 v1 and pushes it back
  const stale = new Device("stale");
  await stale.login("dev@example.com", "password123");
  stale.docId = docId;
  await stale.pull();
  // stale tries to push the pre-deletion version (as if it never saw the tombstone)
  const staleResult = await stale.call("POST", `/docs/${docId}/sync`, {
    baseRev: 0,
    elements: [{ ...stale.elements.get("el2"), version: 1, versionNonce: 222 }],
  });
  check(
    "stale push is rejected",
    staleResult.overwritten === 1,
    staleResult.overwritten,
  );
  const final = await stale.call("GET", `/docs/${docId}`);
  check(
    "element stays deleted on the server",
    final.elements.find((element) => element.id === "el2")?.isDeleted === true,
    final.elements.find((element) => element.id === "el2"),
  );

  console.log("\n== both devices converge ==");
  await A.pull();
  await B.pull();
  const shape = (device) =>
    [...device.elements.values()]
      .map((element) => `${element.id}@${element.version}:${element.versionNonce}:${element.isDeleted ? "del" : element.x}`)
      .sort()
      .join("|");
  check("A and B agree", shape(A) === shape(B), { A: shape(A), B: shape(B) });
  check(
    "final rev matches",
    A.rev === B.rev,
    { A: A.rev, B: B.rev },
  );

  console.log(
    failures === 0 ? "\nALL PASSED\n" : `\n${failures} CHECK(S) FAILED\n`,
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
