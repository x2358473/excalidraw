import { exportScene } from "@excalidraw/excalidraw";
import { cleanAppStateForExport } from "@excalidraw/excalidraw/appState";
import { getNonDeletedElements } from "@excalidraw/element";

import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";

import type {
  ExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";

import { SYNC_THUMB_TIMEOUT, SYNC_THUMB_WIDTH } from "../../app_constants";

import { apiFetch } from "./api";

export type RemoteFileMeta = {
  id: string;
  mimeType: string;
  bytes: number;
};

/**
 * The only appState keys that travel between devices (see `pickAppState`).
 * Typed narrowly so spreading it into `updateScene` stays assignable.
 */
export type SyncAppState = Partial<
  Pick<AppState, "viewBackgroundColor" | "gridSize">
>;

export type RemoteDoc = {
  doc: { id: string; name: string; rev: number; updatedAt: number };
  appState: SyncAppState;
  elements: OrderedExcalidrawElement[];
  files: RemoteFileMeta[];
};

export type DocSummary = {
  id: string;
  name: string;
  rev: number;
  createdAt: number;
  updatedAt: number;
  elementCount: number;
  fileCount: number;
  hasThumb: boolean;
};

export type SyncResult = {
  rev: number;
  elements: OrderedExcalidrawElement[];
  appState: SyncAppState;
  overwritten: number;
  unchanged: boolean;
};

/**
 * Only document-scoped state travels between devices. Theme, zoom, scroll and
 * active tool are per-device on purpose — syncing them makes the other machine
 * jump around.
 */
const pickAppState = (appState: Partial<AppState>) => ({
  viewBackgroundColor: appState.viewBackgroundColor,
  gridSize: appState.gridSize ?? null,
});

const versionKey = (element: { version: number; versionNonce: number }) =>
  `${element.version}:${element.versionNonce}`;

const blobToDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export class SyncClient {
  readonly docId: string;
  /** last revision we know the server is at */
  rev = 0;

  /** elementId -> "version:nonce" we know the server has */
  private synced = new Map<string, string>();
  private lastAppState = "";
  private chain: Promise<unknown> = Promise.resolve();
  private lastThumbAt = 0;

  constructor(docId: string) {
    this.docId = docId;
  }

  // -------------------------------------------------------------------------
  // document list
  // -------------------------------------------------------------------------
  static async list(query = "") {
    const { docs } = await apiFetch<{ docs: DocSummary[] }>(
      `/docs${query ? `?q=${encodeURIComponent(query)}` : ""}`,
    );
    return docs;
  }

  static async create(name: string) {
    const { doc } = await apiFetch<{
      doc: { id: string; name: string; rev: number };
    }>("/docs", { method: "POST", body: { name } });
    return doc;
  }

  static async rename(docId: string, name: string) {
    await apiFetch(`/docs/${docId}`, { method: "PATCH", body: { name } });
  }

  static async remove(docId: string) {
    await apiFetch(`/docs/${docId}`, { method: "DELETE" });
  }

  static async revisions(docId: string) {
    const { revs } = await apiFetch<{
      revs: Array<{ rev: number; createdAt: number }>;
    }>(`/docs/${docId}/revs`);
    return revs;
  }

  static async restore(docId: string, rev: number) {
    return apiFetch<{ rev: number; elements: OrderedExcalidrawElement[] }>(
      `/docs/${docId}/restore/${rev}`,
      { method: "POST" },
    );
  }

  static thumbUrl(docId: string) {
    // path relative to the api base (apiFetch / fetchImageObjectUrl add `/api`)
    return `/docs/${docId}/thumb`;
  }

  // -------------------------------------------------------------------------
  // sync
  // -------------------------------------------------------------------------
  async pull(since = 0) {
    const query = since > 0 ? `?since=${since}` : "";
    const remote = await apiFetch<RemoteDoc>(`/docs/${this.docId}${query}`);
    this.rev = remote.doc.rev;
    if (since === 0) {
      this.synced.clear();
    }
    for (const element of remote.elements) {
      this.synced.set(element.id, versionKey(element));
    }
    this.lastAppState = JSON.stringify(pickAppState(remote.appState || {}));
    return remote;
  }

  /**
   * Pushes only the elements whose version/nonce the server hasn't seen yet.
   *
   * Pushes are chained so two rapid saves can't interleave and race on `rev`.
   */
  async push(
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
  ): Promise<SyncResult | null> {
    const changed = elements.filter(
      (element) => this.synced.get(element.id) !== versionKey(element),
    );
    const nextAppState = pickAppState(appState);
    const appStateChanged = JSON.stringify(nextAppState) !== this.lastAppState;

    if (!changed.length && !appStateChanged) {
      return null;
    }

    const task = this.chain.then(() =>
      this.send(changed, appStateChanged ? nextAppState : undefined),
    );
    this.chain = task.catch(() => undefined);
    return task;
  }

  private async send(
    elements: readonly OrderedExcalidrawElement[],
    appState: ReturnType<typeof pickAppState> | undefined,
  ): Promise<SyncResult> {
    const result = await apiFetch<SyncResult>(`/docs/${this.docId}/sync`, {
      method: "POST",
      body: { baseRev: this.rev, elements, appState },
    });

    this.rev = result.rev;
    for (const element of elements) {
      this.synced.set(element.id, versionKey(element));
    }
    // conflicts: the server copy won, remember its version so we don't
    // re-push ours forever
    for (const element of result.elements) {
      this.synced.set(element.id, versionKey(element));
    }
    if (result.appState) {
      this.lastAppState = JSON.stringify(pickAppState(result.appState));
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // thumbnail (rendered client-side, so the server needs no headless canvas)
  // -------------------------------------------------------------------------
  async uploadThumbnail(
    elements: readonly ExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) {
    const at = Date.now();
    if (at - this.lastThumbAt < SYNC_THUMB_TIMEOUT) {
      return false;
    }
    if (!elements.length) {
      return false;
    }
    this.lastThumbAt = at;

    try {
      const blob = await exportScene({
        type: "png",
        data: {
          elements: getNonDeletedElements(elements),
          appState: cleanAppStateForExport(appState),
          files,
        },
        config: {
          maxWidthOrHeight: SYNC_THUMB_WIDTH,
          canvasBackgroundColor: appState.viewBackgroundColor,
          theme: appState.theme,
        },
      });
      await apiFetch(`/docs/${this.docId}/thumb`, {
        method: "POST",
        body: { dataURL: await blobToDataURL(blob) },
      });
      return true;
    } catch (error) {
      console.warn("[sync] thumbnail upload failed", error);
      return false;
    }
  }
}
