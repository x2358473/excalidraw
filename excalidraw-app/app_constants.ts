// time constants (ms)
export const SAVE_TO_LOCAL_STORAGE_TIMEOUT = 300;
export const INITIAL_SCENE_UPDATE_TIMEOUT = 5000;
export const FILE_UPLOAD_TIMEOUT = 300;
export const LOAD_IMAGES_TIMEOUT = 500;
export const SYNC_FULL_SCENE_INTERVAL_MS = 20000;
export const SYNC_BROWSER_TABS_TIMEOUT = 50;
export const DELETED_ELEMENT_TIMEOUT = 24 * 60 * 60 * 1000; // 1 day

// should be aligned with MAX_ALLOWED_FILE_BYTES
export const FILE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024; // 4 MiB
// 1 year (https://stackoverflow.com/a/25201898/927631)
export const FILE_CACHE_MAX_AGE_SEC = 31536000;

export const WS_EVENTS = {
  JOIN_ROOM: "join-room",
  SERVER_VOLATILE: "server-volatile-broadcast",
  SERVER: "server-broadcast",
  CLIENT: "client-broadcast",
  // the same four in the second message format (`collabMessageFormat.ts` in
  // the editor), on a server that relays it
  JOIN_ROOM_V2: "join-room-v2",
  SERVER_VOLATILE_V2: "server-volatile-broadcast-v2",
  SERVER_V2: "server-broadcast-v2",
  CLIENT_V2: "client-broadcast-v2",
  USER_FOLLOW_CHANGE: "user-follow",
  USER_FOLLOW_ROOM_CHANGE: "user-follow-room-change",
} as const;

export enum WS_SUBTYPES {
  INVALID_RESPONSE = "INVALID_RESPONSE",
  INIT = "SCENE_INIT",
  UPDATE = "SCENE_UPDATE",
  MOUSE_LOCATION = "MOUSE_LOCATION",
  IDLE_STATUS = "IDLE_STATUS",
  USER_VISIBLE_SCENE_BOUNDS = "USER_VISIBLE_SCENE_BOUNDS",
  /** second message format only */
  ELEMENTS_REQUEST = "ELEMENTS_REQUEST",
  /** a user that joined is sent the scene, or has it (see `JoinAnswers`) */
  JOIN_ANSWERED = "JOIN_ANSWERED",
}

export const FIREBASE_STORAGE_PREFIXES = {
  shareLinkFiles: `/files/shareLinks`,
  collabFiles: `/files/rooms`,
};

export const ROOM_ID_BYTES = 10;

export const STORAGE_KEYS = {
  LOCAL_STORAGE_ELEMENTS: "excalidraw",
  LOCAL_STORAGE_APP_STATE: "excalidraw-state",
  LOCAL_STORAGE_COLLAB: "excalidraw-collab",
  LOCAL_STORAGE_THEME: "excalidraw-theme",
  LOCAL_STORAGE_DEBUG: "excalidraw-debug",
  VERSION_DATA_STATE: "version-dataState",
  VERSION_FILES: "version-files",

  IDB_LIBRARY: "excalidraw-library",
  IDB_TTD_CHATS: "excalidraw-ttd-chats",

  // do not use apart from migrations
  __LEGACY_LOCAL_STORAGE_LIBRARY: "excalidraw-library",
} as const;

// ---------------------------------------------------------------------------
// account sync (`?doc=<id>`)
//
// Storage is namespaced per document so that several tabs editing different
// boards don't overwrite each other's localStorage entry. Without a doc id the
// keys stay exactly as before, keeping the local-only mode intact.
// ---------------------------------------------------------------------------
export const SYNC_DOC_PARAM = "doc";

/** base url of the sync server; empty string => same origin (vite proxy/nginx) */
export const SYNC_BASE_URL = import.meta.env.VITE_APP_SYNC_URL || "";

/** push debounce for cloud sync (independent from the local 300ms save) */
export const SYNC_PUSH_TIMEOUT = 1200;
/** minimum interval between automatic focus/visibility delta pulls */
export const SYNC_PULL_MIN_INTERVAL = 5_000;
/** how often we re-render + upload a thumbnail at most */
export const SYNC_THUMB_TIMEOUT = 30_000;
export const SYNC_THUMB_WIDTH = 480;

let activeDocId: string | null = null;

export const getActiveDocId = () => activeDocId;

export const setActiveDocId = (docId: string | null) => {
  activeDocId = docId;
};

/** namespaces a storage key by the active document */
export const storageKey = (key: string) =>
  activeDocId ? `${key}:${activeDocId}` : key;

export const readDocIdFromLocation = () => {
  try {
    return new URLSearchParams(window.location.search).get(SYNC_DOC_PARAM);
  } catch {
    return null;
  }
};

export const SYNC_INVITE_PARAM = "invite";

/** pre-fills the sign-up form from the `?invite=CODE` links the console hands out */
export const readInviteFromLocation = () => {
  try {
    return (
      new URLSearchParams(window.location.search).get(SYNC_INVITE_PARAM) || ""
    );
  } catch {
    return "";
  }
};

export const clearInviteFromLocation = () => {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(SYNC_INVITE_PARAM)) {
      return;
    }
    url.searchParams.delete(SYNC_INVITE_PARAM);
    window.history.replaceState(null, "", url.toString());
  } catch {
    // ignore
  }
};

export const docUrl = (docId: string | null) => {
  const url = new URL(window.location.href);
  url.searchParams.delete(SYNC_DOC_PARAM);
  url.searchParams.delete(SYNC_INVITE_PARAM);
  url.hash = "";
  if (docId) {
    url.searchParams.set(SYNC_DOC_PARAM, docId);
  }
  return url.toString();
};
