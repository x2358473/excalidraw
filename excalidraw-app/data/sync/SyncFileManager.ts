import type { BinaryFileData } from "@excalidraw/excalidraw/types";

import type { FileId } from "@excalidraw/element/types";

import { FileStatusStore } from "../fileStatusStore";
import { FileManager } from "../FileManager";

import { apiFetch } from "./api";

type UploadResponse = { savedFiles: FileId[]; erroredFiles: FileId[] };
type FetchResponse = {
  files: BinaryFileData[];
  erroredFiles: FileId[];
};

/** upload at most this many files per request (keeps the body under the limit) */
const UPLOAD_BATCH = 3;

const loadFiles = async (docId: string, ids: FileId[]) => {
  const loadedFiles: BinaryFileData[] = [];
  const erroredFiles = new Map<FileId, true>();

  if (!ids.length) {
    return { loadedFiles, erroredFiles };
  }

  try {
    const { files, erroredFiles: failed } = await apiFetch<FetchResponse>(
      `/docs/${docId}/files/get`,
      { method: "POST", body: { ids } },
    );
    loadedFiles.push(...files);
    for (const id of failed) {
      erroredFiles.set(id, true);
    }
  } catch (error) {
    console.warn("[sync] loading files failed", error);
    for (const id of ids) {
      erroredFiles.set(id, true);
    }
  }

  return { loadedFiles, erroredFiles };
};

const saveFiles = async (
  docId: string,
  addedFiles: Map<FileId, BinaryFileData>,
) => {
  const savedFiles = new Map<FileId, BinaryFileData>();
  const erroredFiles = new Map<FileId, BinaryFileData>();

  const entries = [...addedFiles];
  for (let index = 0; index < entries.length; index += UPLOAD_BATCH) {
    const batch = entries.slice(index, index + UPLOAD_BATCH);
    try {
      const { savedFiles: saved, erroredFiles: failed } =
        await apiFetch<UploadResponse>(`/docs/${docId}/files`, {
          method: "POST",
          body: {
            files: batch.map(([id, file]) => ({
              id,
              mimeType: file.mimeType,
              dataURL: file.dataURL,
            })),
          },
        });
      for (const [id, file] of batch) {
        if (saved.includes(id)) {
          savedFiles.set(id, file);
        }
      }
      for (const id of failed) {
        const file = addedFiles.get(id);
        if (file) {
          erroredFiles.set(id, file);
        }
      }
    } catch (error) {
      console.warn("[sync] uploading files failed", error);
      for (const [id, file] of batch) {
        erroredFiles.set(id, file);
      }
    }
  }

  return { savedFiles, erroredFiles };
};

/**
 * Drop-in replacement for `LocalFileManager` that stores binary files on the
 * sync server. `FileManager` was written with exactly this seam in mind, so
 * the editor needs no changes.
 */
export class SyncFileManager extends FileManager {
  constructor(docId: string) {
    super({
      onFileStatusChange: FileStatusStore.updateStatuses.bind(FileStatusStore),
      getFiles: (ids: FileId[]) => loadFiles(docId, ids),
      saveFiles: ({ addedFiles }) => saveFiles(docId, addedFiles),
    });
  }
}
