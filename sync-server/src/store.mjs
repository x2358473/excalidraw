import fs from "node:fs";
import path from "node:path";

import { config } from "./config.mjs";
import { open, seal } from "./seal.mjs";

const filesRoot = path.join(config.dataDir, "files");
const thumbsRoot = path.join(config.dataDir, "thumbs");

const safe = (value) => {
  const cleaned = String(value).replace(/[^A-Za-z0-9_-]/g, "");
  if (!cleaned) {
    throw new Error("invalid id");
  }
  return cleaned;
};

const ensureDir = (dir) => fs.mkdirSync(dir, { recursive: true });

/** Accepts `data:<mime>;base64,<payload>` and returns { mime, bytes }. */
export const parseDataURL = (dataURL) => {
  if (typeof dataURL !== "string") {
    throw new Error("file data must be a dataURL string");
  }
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataURL);
  if (!match) {
    throw new Error("malformed dataURL");
  }
  const mime = match[1] || "application/octet-stream";
  const body = match[3] || "";
  const bytes = match[2]
    ? Buffer.from(body, "base64")
    : Buffer.from(decodeURIComponent(body), "utf8");
  return { mime, bytes };
};

export const toDataURL = (mime, bytes) =>
  `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

// ---------------------------------------------------------------------------
// per-document binary files
// ---------------------------------------------------------------------------
export const writeDocFile = (docId, fileId, bytes) => {
  const dir = path.join(filesRoot, safe(docId));
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, safe(fileId)), seal(bytes));
  return `files/${safe(docId)}/${safe(fileId)}`;
};

export const readDocFile = (docId, fileId) =>
  open(fs.readFileSync(path.join(filesRoot, safe(docId), safe(fileId))));

export const docFileExists = (docId, fileId) =>
  fs.existsSync(path.join(filesRoot, safe(docId), safe(fileId)));

export const removeDocFiles = (docId) => {
  fs.rmSync(path.join(filesRoot, safe(docId)), { recursive: true, force: true });
  fs.rmSync(path.join(thumbsRoot, `${safe(docId)}`), {
    recursive: true,
    force: true,
  });
};

// ---------------------------------------------------------------------------
// thumbnails (uploaded by the client, so the server needs no headless canvas)
// ---------------------------------------------------------------------------
export const writeThumb = (docId, bytes) => {
  ensureDir(thumbsRoot);
  fs.writeFileSync(path.join(thumbsRoot, safe(docId)), seal(bytes));
  return `thumbs/${safe(docId)}`;
};

export const readThumb = (docId) => {
  const file = path.join(thumbsRoot, safe(docId));
  if (!fs.existsSync(file)) {
    return null;
  }
  return open(fs.readFileSync(file));
};

export const removeThumb = (docId) => {
  fs.rmSync(path.join(thumbsRoot, safe(docId)), { force: true });
};
