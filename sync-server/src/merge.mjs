/**
 * Element-level reconciliation.
 *
 * This mirrors `shouldDiscardRemoteElement()` in
 * packages/excalidraw/data/reconcile.ts — the same rule the editor uses against
 * remote collaborators, so a synced document behaves exactly like a
 * collaboratively edited one:
 *
 *   - higher `version` wins
 *   - same version -> lower `versionNonce` wins (deterministic, no clock use)
 *
 * We only compare the two public metadata fields, so the server never needs to
 * understand element geometry, and ordering (`index`) is left to the client,
 * which runs `restoreElements()` on load anyway.
 */
export const compareVersions = (a, b) => {
  if (a.version !== b.version) {
    return a.version - b.version;
  }
  // lower nonce wins => invert the comparison
  return b.versionNonce - a.versionNonce;
};

/** true when `incoming` should replace `existing` */
export const incomingWins = (incoming, existing) => {
  if (!existing) {
    return true;
  }
  return compareVersions(incoming, existing) > 0;
};

/**
 * Normalize an element into the small shape we persist metadata for.
 * Returns null when the element is not syncable (missing id/version).
 */
export const toRecord = (element) => {
  if (!element || typeof element.id !== "string") {
    return null;
  }
  const version = Number(element.version);
  const versionNonce = Number(element.versionNonce);
  if (!Number.isFinite(version) || !Number.isFinite(versionNonce)) {
    return null;
  }
  return {
    id: element.id,
    version,
    versionNonce,
    isDeleted: element.isDeleted ? 1 : 0,
    element,
  };
};
