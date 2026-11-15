/**
 * Static hosting e2e for the built admin SPA.
 *
 * The console is served by the sync server itself, so the things that actually
 * break in production are deployment-shaped: a wrong asset `base`, a chunk that
 * 404s, a cache header that pins a stale index.html, or a CSP that blocks the
 * lazily imported view chunks. This test fetches what index.html references and
 * checks the headers around it.
 *
 * Run: node test/admin-assets.test.mjs
 * (skips cleanly when admin/dist has not been built)
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 3198;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const pkgRoot = path.join(import.meta.dirname, "..");
const distRoot = path.join(pkgRoot, "admin", "dist");
const indexPath = path.join(distRoot, "index.html");

if (!fs.existsSync(indexPath)) {
  console.log("admin/dist is not built — run `npm --prefix admin run build` first; skipping.");
  process.exit(0);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-assets-test-"));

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
  cwd: pkgRoot,
  env: {
    ...process.env,
    SYNC_PORT: String(PORT),
    SYNC_DATA_DIR: dataDir,
    SYNC_ADMIN_EMAIL: "root@example.com",
    SYNC_ADMIN_PASSWORD: "sup3rSecret!",
  },
  stdio: "ignore",
});

const waitForHealth = async () => {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${ORIGIN}/api/health`);
      if (res.ok) {
        return;
      }
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("server did not start");
};

const MIME = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

const cleanup = async () => {
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill();
  await exited;
  // SQLite keeps the WAL files open until the process is really gone
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
};

try {
  await waitForHealth();

  const indexRes = await fetch(`${ORIGIN}/admin`);
  const html = await indexRes.text();
  console.log("\n[index.html]");
  check("served as html", (indexRes.headers.get("content-type") || "").includes("text/html"));
  check("is not cached", (indexRes.headers.get("cache-control") || "").includes("no-store"));
  check("mounts the SPA", html.includes('<div id="app">'));

  const csp = indexRes.headers.get("content-security-policy") || "";
  check("CSP locks the origin", csp.includes("default-src 'self'"), csp);
  check("CSP blocks framing", csp.includes("frame-ancestors 'none'"), csp);
  check("CSP allows no remote script", !/script-src[^;]*https?:/.test(csp), csp);

  console.log("\n[asset references]");
  check("no absolute remote URLs in the shell", !/ (src|href)="https?:\/\//.test(html));

  const references = [...html.matchAll(/(?:src|href)="(\/admin\/[^"]+)"/g)].map((match) => match[1]);
  check("shell references at least a script and a stylesheet", references.length >= 2, references);

  for (const reference of references) {
    const res = await fetch(`${ORIGIN}${reference}`);
    const extension = path.extname(reference);
    const contentType = res.headers.get("content-type") || "";
    const cache = res.headers.get("cache-control") || "";
    console.log(`  …. ${reference} ${res.status} ${contentType} ${cache}`);
    check(`${reference} is served`, res.ok);
    check(
      `${reference} has the right content type`,
      contentType.includes(MIME[extension] || ""),
      contentType,
    );
    check(`${reference} is immutable`, cache.includes("immutable"), cache);
    // drain the body so the connection can be reused
    await res.arrayBuffer();
  }

  console.log("\n[code splitting]");
  const assets = fs.readdirSync(path.join(distRoot, "assets"));
  const chunks = assets.filter((name) => name.endsWith(".js"));
  check("views are split into their own chunks", chunks.length >= 6, chunks);
  check(
    "echarts lives in its own chunk",
    chunks.some((name) => name.startsWith("echarts-")),
    chunks,
  );
  const shellChunk = chunks.find((name) => name.startsWith("index-"));
  const shellSource = fs.readFileSync(path.join(distRoot, "assets", shellChunk), "utf8");
  check("the shell does not inline echarts", !shellSource.includes("zrender"), shellChunk);

  console.log("\n[hardening]");
  const traversal = await fetch(`${ORIGIN}/admin/assets/../../src/server.mjs`);
  const traversalBody = await traversal.text();
  check("a traversal attempt does not leak the server source", !traversalBody.includes("createAdminHandler"));

  const missing = await fetch(`${ORIGIN}/admin/assets/does-not-exist.js`);
  check("a missing chunk is a 404", missing.status === 404, missing.status);

  const runtimeConfig = await fetch(`${ORIGIN}/api/admin/session`);
  check("api still answers json", (runtimeConfig.headers.get("content-type") || "").includes("application/json"));
  await runtimeConfig.arrayBuffer();
} catch (error) {
  failures++;
  console.log(`  FAIL ${error.stack || error.message}`);
} finally {
  await cleanup();
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
