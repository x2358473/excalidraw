import crypto from "node:crypto";

import { atRestEnabled, config } from "./config.mjs";

/**
 * At-rest sealing.
 *
 * Layout: [1 byte version][12 byte iv][16 byte tag][ciphertext]
 * `crypto.createCipheriv` returns ciphertext||tag, so we only prefix iv.
 */
const MAGIC = 0xa7;

let cachedKey = null;
const keyFor = () => {
  if (cachedKey) {
    return cachedKey;
  }
  cachedKey = crypto.createHash("sha256").update(config.masterKey).digest();
  return cachedKey;
};

export const seal = (plainBuffer) => {
  const buffer = Buffer.isBuffer(plainBuffer)
    ? plainBuffer
    : Buffer.from(plainBuffer);
  if (!atRestEnabled()) {
    return buffer;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFor(), iv);
  const body = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([Buffer.from([MAGIC]), iv, cipher.getAuthTag(), body]);
};

export const open = (buffer) => {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (!atRestEnabled()) {
    return buf;
  }
  if (buf.length < 29 || buf[0] !== MAGIC) {
    throw new Error("payload is not sealed with the configured key");
  }
  const iv = buf.subarray(1, 13);
  const tag = buf.subarray(13, 29);
  const body = buf.subarray(29);
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFor(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
};

/** Seal/unseal JSON values. */
export const sealJSON = (value) =>
  seal(Buffer.from(JSON.stringify(value), "utf8"));
export const openJSON = (buffer) => JSON.parse(open(buffer).toString("utf8"));
