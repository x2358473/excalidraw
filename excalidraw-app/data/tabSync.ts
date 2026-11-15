/**
 * Cross-tab change detection.
 *
 * Each save bumps a timestamp under a storage key; other tabs compare it with
 * the value they last saw. Keys are document-scoped (see `storageKey()` in
 * app_constants), so two tabs on different boards no longer see each other.
 */
const LOCAL_STATE_VERSIONS = new Map<string, number>();

/**
 * Registers the keys this tab tracks. Call once per storage key that can be
 * written by another tab.
 */
export const trackBrowserStateVersion = (key: string) => {
  if (!LOCAL_STATE_VERSIONS.has(key)) {
    LOCAL_STATE_VERSIONS.set(key, -1);
  }
};

export const isBrowserStorageStateNewer = (key: string) => {
  if (!LOCAL_STATE_VERSIONS.has(key)) {
    LOCAL_STATE_VERSIONS.set(key, -1);
  }
  let storageTimestamp = -1;
  try {
    storageTimestamp = JSON.parse(localStorage.getItem(key) || "-1");
  } catch {
    storageTimestamp = -1;
  }
  return storageTimestamp > (LOCAL_STATE_VERSIONS.get(key) ?? -1);
};

export const updateBrowserStateVersion = (key: string) => {
  const timestamp = Date.now();
  try {
    localStorage.setItem(key, JSON.stringify(timestamp));
    LOCAL_STATE_VERSIONS.set(key, timestamp);
  } catch (error) {
    console.error("error while updating browser state verison", error);
  }
};

export const resetBrowserStateVersions = () => {
  for (const key of LOCAL_STATE_VERSIONS.keys()) {
    const timestamp = -1;
    try {
      localStorage.setItem(key, JSON.stringify(timestamp));
    } catch (error) {
      console.error(error);
    }
    LOCAL_STATE_VERSIONS.set(key, timestamp);
  }
};
