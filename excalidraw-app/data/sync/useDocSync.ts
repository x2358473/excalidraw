import { CaptureUpdateAction, reconcileElements } from "@excalidraw/excalidraw";
import { isTestEnv } from "@excalidraw/common";
import { isInitializedImageElement } from "@excalidraw/element";
import { useCallback, useEffect, useRef, useState } from "react";

import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";

import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

import type {
  FileId,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";

import { appJotaiStore, atom, useAtomValue } from "../../app-jotai";
import { appLangCodeAtom } from "../../app-language/language-state";
import { getActiveDocId, SYNC_PUSH_TIMEOUT } from "../../app_constants";
import { updateStaleImageStatuses } from "../FileManager";

import { SyncError } from "./api";
import { refreshSession, syncUserAtom } from "./auth";
import { syncString } from "./strings";
import { SyncClient } from "./SyncClient";
import { SyncFileManager } from "./SyncFileManager";

export type SyncStatus = "idle" | "pulling" | "pushing" | "offline" | "error";

export type SyncStateInfo = {
  status: SyncStatus;
  docId: string | null;
  docName: string;
  error: string | null;
  /** elements the server had a newer copy of during the last push */
  conflicts: number;
  lastSyncedAt: number | null;
};

const INITIAL_SYNC_STATE: SyncStateInfo = {
  status: "idle",
  docId: null,
  docName: "",
  error: null,
  conflicts: 0,
  lastSyncedAt: null,
};

export const syncStateAtom = atom<SyncStateInfo>(INITIAL_SYNC_STATE);

const fileIdsToLoad = (
  elements: readonly OrderedExcalidrawElement[],
  haveFiles: Record<string, unknown>,
) => {
  const ids: FileId[] = [];
  for (const element of elements) {
    if (
      isInitializedImageElement(element) &&
      !element.isDeleted &&
      !haveFiles[element.fileId] &&
      !ids.includes(element.fileId)
    ) {
      ids.push(element.fileId);
    }
  }
  return ids;
};

/**
 * Wires a document to the sync server.
 *
 * Local-first: the scene is already restored from localStorage before this
 * runs, so the canvas is usable immediately; the remote copy is merged on top
 * using the same `reconcileElements()` the live-collaboration feature uses.
 */
export const useDocSync = (excalidrawAPI: ExcalidrawImperativeAPI | null) => {
  const docId = getActiveDocId();
  const user = useAtomValue(syncUserAtom);
  const userId = user?.id ?? null;

  const clientRef = useRef<SyncClient | null>(null);
  const filesRef = useRef<SyncFileManager | null>(null);
  const pendingRef = useRef<{
    elements: readonly OrderedExcalidrawElement[];
    appState: AppState;
  } | null>(null);
  const timerRef = useRef(0);
  /** assigned once `flush` exists; lets the pull effect kick a pending push */
  const flushRef = useRef<() => void>(() => {});
  const [docName, setDocName] = useState("");
  const [state, setState] = useState<SyncStateInfo>(INITIAL_SYNC_STATE);

  const publish = useCallback((next: Partial<SyncStateInfo>) => {
    setState((previous) => ({ ...previous, ...next }));
  }, []);

  // ---------------------------------------------------------------------------
  // session
  // ---------------------------------------------------------------------------
  useEffect(() => {
    // tests run in jsdom without a server: don't fire a request on mount
    if (isTestEnv()) {
      return;
    }
    void refreshSession();
  }, []);

  // ---------------------------------------------------------------------------
  // pull the document once (session + api ready)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!docId || !excalidrawAPI || !userId) {
      return;
    }

    let cancelled = false;
    const client = new SyncClient(docId);
    const fileManager = new SyncFileManager(docId);

    publish({ status: "pulling", docId, error: null });

    (async () => {
      try {
        const remote = await client.pull();
        if (cancelled) {
          return;
        }

        clientRef.current = client;
        filesRef.current = fileManager;
        setDocName(remote.doc.name);

        const localElements =
          excalidrawAPI.getSceneElementsIncludingDeleted() as readonly OrderedExcalidrawElement[];

        const localAppState = excalidrawAPI.getAppState();

        const merged = reconcileElements(
          localElements,
          remote.elements as unknown as RemoteExcalidrawElement[],
          localAppState,
        );

        excalidrawAPI.updateScene({
          elements: merged,
          // Only the two document-scoped keys can change remotely; falling back
          // to the local value keeps `updateScene`'s `Pick<AppState, K>` happy.
          appState: {
            viewBackgroundColor:
              remote.appState.viewBackgroundColor ??
              localAppState.viewBackgroundColor,
            gridSize: remote.appState.gridSize ?? localAppState.gridSize,
            isLoading: false,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });

        const missing = fileIdsToLoad(
          merged as readonly OrderedExcalidrawElement[],
          excalidrawAPI.getFiles(),
        );
        if (missing.length) {
          const { loadedFiles, erroredFiles } = await fileManager.getFiles(
            missing,
          );
          if (cancelled) {
            return;
          }
          if (loadedFiles.length) {
            excalidrawAPI.addFiles(loadedFiles);
          }
          if (erroredFiles.size) {
            updateStaleImageStatuses({
              excalidrawAPI,
              erroredFiles,
              elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
            });
          }
        }

        publish({
          status: "idle",
          lastSyncedAt: Date.now(),
          error: null,
          conflicts: 0,
        });

        // edits made while the doc was still loading are still queued
        if (pendingRef.current) {
          flushRef.current();
        }
      } catch (error: any) {
        if (cancelled) {
          return;
        }
        if (error instanceof SyncError && error.status === 404) {
          publish({
            status: "error",
            error: syncString(
              appJotaiStore.get(appLangCodeAtom),
              "errDocNotFound",
            ),
          });
          return;
        }
        console.warn("[sync] pull failed", error);
        publish({
          status: error instanceof SyncError ? "error" : "offline",
          error:
            error?.message ||
            syncString(appJotaiStore.get(appLangCodeAtom), "error"),
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [docId, excalidrawAPI, userId, publish]);

  // ---------------------------------------------------------------------------
  // push (debounced)
  // ---------------------------------------------------------------------------
  const flush = useCallback(async () => {
    timerRef.current = 0;
    const pending = pendingRef.current;
    const client = clientRef.current;
    const fileManager = filesRef.current;

    // not ready yet (pull still running): keep the pending batch
    if (!pending || !client) {
      return;
    }
    pendingRef.current = null;

    publish({ status: "pushing" });
    try {
      const result = await client.push(pending.elements, pending.appState);
      if (!result) {
        publish({ status: "idle" });
        return;
      }

      if (result.elements.length && excalidrawAPI) {
        // the server won on some elements (another device edited them): merge
        // the winners back into the live scene
        const merged = reconcileElements(
          excalidrawAPI.getSceneElementsIncludingDeleted() as readonly OrderedExcalidrawElement[],
          result.elements as unknown as RemoteExcalidrawElement[],
          excalidrawAPI.getAppState(),
        );
        excalidrawAPI.updateScene({
          elements: merged,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }

      if (fileManager && excalidrawAPI) {
        void fileManager
          .saveFiles({
            elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
            files: excalidrawAPI.getFiles(),
          })
          .catch((error) => console.warn("[sync] file upload failed", error));
      }

      if (excalidrawAPI) {
        void client
          .uploadThumbnail(
            excalidrawAPI.getSceneElementsIncludingDeleted(),
            excalidrawAPI.getAppState(),
            excalidrawAPI.getFiles(),
          )
          .catch(() => undefined);
      }

      publish({
        status: "idle",
        lastSyncedAt: Date.now(),
        conflicts: result.overwritten,
        error: null,
      });
    } catch (error: any) {
      console.warn("[sync] push failed", error);
      publish({
        status: error instanceof SyncError ? "error" : "offline",
        error:
          error?.message ||
          syncString(appJotaiStore.get(appLangCodeAtom), "error"),
      });
    }
  }, [excalidrawAPI, publish]);

  const push = useCallback(
    (elements: readonly OrderedExcalidrawElement[], appState: AppState) => {
      pendingRef.current = { elements, appState };
      if (timerRef.current) {
        return;
      }
      timerRef.current = window.setTimeout(() => {
        void flushRef.current();
      }, SYNC_PUSH_TIMEOUT);
    },
    [],
  );

  useEffect(() => {
    flushRef.current = () => {
      void flush();
    };
  }, [flush]);

  // flush when the tab is hidden or the page is being left, so a quick
  // close doesn't lose the last strokes
  useEffect(() => {
    const onHide = () => {
      if (document.hidden && pendingRef.current) {
        void flush();
      }
    };
    const onPageHide = () => {
      if (pendingRef.current) {
        void flush();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [flush]);

  return {
    docId,
    docName,
    state,
    /** true when a document is open and the user is authenticated */
    syncEnabled: !!docId && !!userId,
    push,
    /** used by the dialog right after a rename */
    setDocName,
  };
};
