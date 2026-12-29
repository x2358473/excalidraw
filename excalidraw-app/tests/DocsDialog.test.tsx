import { EditorJotaiProvider } from "@excalidraw/excalidraw/editor-jotai";
import { fireEvent, render, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { appJotaiStore, Provider } from "../app-jotai";
import { clearInviteFromLocation } from "../app_constants";
import {
  DocsDialog,
  DocsDialogHost,
  docsDialogStateAtom,
} from "../components/DocsDialog";
import { syncAuthCheckedAtom, syncUserAtom } from "../data/sync/auth";
import { SyncClient } from "../data/sync/SyncClient";

import type { LocalSceneSnapshot } from "../components/DocsDialog";
import type { DocSummary } from "../data/sync/SyncClient";

const pushSpy = vi.fn().mockResolvedValue(null);
const uploadThumbSpy = vi.fn().mockResolvedValue(false);
const saveFilesSpy = vi.fn().mockResolvedValue({
  savedFiles: new Map(),
  erroredFiles: new Map(),
});

vi.mock("@excalidraw/excalidraw/components/Dialog", () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dialog">{children}</div>
  ),
}));

vi.mock("../data/sync/auth", async () => {
  const actual = await vi.importActual<typeof import("../data/sync/auth")>(
    "../data/sync/auth",
  );
  return {
    ...actual,
    refreshSession: vi.fn().mockResolvedValue(null),
  };
});

vi.mock("../data/sync/SyncFileManager", () => ({
  SyncFileManager: class {
    saveFiles = saveFilesSpy;
  },
}));

vi.mock("../data/sync/SyncClient", () => {
  const list = vi.fn();
  const create = vi.fn();
  const rename = vi.fn();
  const remove = vi.fn();
  const revisions = vi.fn();
  const restore = vi.fn();
  const thumbUrl = vi.fn((id: string) => `/docs/${id}/thumb`);

  return {
    SyncClient: class {
      static list = list;
      static create = create;
      static rename = rename;
      static remove = remove;
      static revisions = revisions;
      static restore = restore;
      static thumbUrl = thumbUrl;

      push = pushSpy;
      uploadThumbnail = uploadThumbSpy;
    },
  };
});

const sampleDoc = (overrides: Partial<DocSummary> = {}): DocSummary => ({
  id: "doc-1",
  name: "Architecture",
  rev: 3,
  createdAt: Date.now() - 60_000,
  updatedAt: Date.now() - 5_000,
  elementCount: 4,
  fileCount: 0,
  hasThumb: false,
  ...overrides,
});

const renderHost = () =>
  render(
    <Provider store={appJotaiStore}>
      <EditorJotaiProvider>
        <DocsDialogHost currentDocId={null} />
      </EditorJotaiProvider>
    </Provider>,
  );

const renderSignedInDialog = (
  props: Partial<React.ComponentProps<typeof DocsDialog>> = {},
) => {
  appJotaiStore.set(syncAuthCheckedAtom, true);
  appJotaiStore.set(syncUserAtom, { id: "u1", email: "me@example.com" });
  return render(
    <Provider store={appJotaiStore}>
      <EditorJotaiProvider>
        <DocsDialog currentDocId="doc-1" onClose={vi.fn()} {...props} />
      </EditorJotaiProvider>
    </Provider>,
  );
};

const clickButtonByText = (container: HTMLElement, text: string) => {
  const btn = Array.from(container.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === text,
  );
  if (!btn) {
    throw new Error(`Button "${text}" not found`);
  }
  fireEvent.click(btn);
};

describe("DocsDialogHost invite flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appJotaiStore.set(docsDialogStateAtom, false);
    appJotaiStore.set(syncAuthCheckedAtom, false);
    appJotaiStore.set(syncUserAtom, null);
    window.history.replaceState(null, "", "/");
  });

  it("auto-opens in register mode with prefilled invite when signed out", async () => {
    window.history.replaceState(null, "", "/?invite=ABCD-EFGH-JKLM");
    appJotaiStore.set(syncAuthCheckedAtom, true);

    const { container } = renderHost();

    await waitFor(() => {
      expect(appJotaiStore.get(docsDialogStateAtom)).toBe(true);
    });

    const inviteInput = container.querySelector(
      'input[type="text"]',
    ) as HTMLInputElement | null;
    expect(inviteInput).not.toBeNull();
    expect(inviteInput?.value).toBe("ABCD-EFGH-JKLM");
  });

  it("does not auto-open when the user is already signed in", () => {
    window.history.replaceState(null, "", "/?invite=ABCD-EFGH-JKLM");
    appJotaiStore.set(syncAuthCheckedAtom, true);
    appJotaiStore.set(syncUserAtom, { id: "u1", email: "me@example.com" });

    renderHost();

    expect(appJotaiStore.get(docsDialogStateAtom)).toBe(false);
  });

  it("clears only the invite query param while preserving doc", () => {
    window.history.replaceState(
      null,
      "",
      "/?doc=board-123&invite=ABCD-EFGH-JKLM",
    );

    clearInviteFromLocation();

    const params = new URLSearchParams(window.location.search);
    expect(params.has("invite")).toBe(false);
    expect(params.get("doc")).toBe("board-123");
  });
});

describe("DocsDialog P1 flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(SyncClient.list).mockResolvedValue([sampleDoc()]);
    vi.mocked(SyncClient.rename).mockResolvedValue(undefined);
    vi.mocked(SyncClient.remove).mockResolvedValue(undefined);
    vi.mocked(SyncClient.create).mockResolvedValue({
      id: "doc-new",
      name: "Board",
      rev: 0,
    });
    vi.mocked(SyncClient.revisions).mockResolvedValue([
      { rev: 1, createdAt: Date.now() - 120_000 },
    ]);
    vi.mocked(SyncClient.restore).mockResolvedValue({
      rev: 4,
      elements: [],
    });
  });

  it("renames a board inline without calling window.prompt", async () => {
    const promptSpy = vi.spyOn(window, "prompt");
    const onDocRenamed = vi.fn();
    const { container } = renderSignedInDialog({ onDocRenamed });

    await waitFor(() => {
      expect(container.textContent).toContain("Architecture");
    });

    clickButtonByText(container, "Rename");

    const input = container.querySelector(
      ".DocsDialog__renameForm input",
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    fireEvent.change(input, { target: { value: "Roadmap" } });
    fireEvent.submit(container.querySelector(".DocsDialog__renameForm")!);

    await waitFor(() => {
      expect(SyncClient.rename).toHaveBeenCalledWith("doc-1", "Roadmap");
    });
    expect(onDocRenamed).toHaveBeenCalledWith("doc-1", "Roadmap");
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it("deletes a board with inline confirmation instead of window.confirm", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const { container } = renderSignedInDialog({ currentDocId: "other-doc" });

    await waitFor(() => {
      expect(container.textContent).toContain("Architecture");
    });

    clickButtonByText(container, "Delete");
    expect(container.textContent).toContain("Delete?");

    clickButtonByText(container, "Cancel");
    expect(SyncClient.remove).not.toHaveBeenCalled();

    clickButtonByText(container, "Delete");
    clickButtonByText(container, "Confirm");

    await waitFor(() => {
      expect(SyncClient.remove).toHaveBeenCalledWith("doc-1");
    });
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("offers local-to-cloud migration only in local mode with elements", async () => {
    const localScene = {
      elements: [{ id: "el1" }],
      appState: { viewBackgroundColor: "#ffffff" },
      files: {},
    } as unknown as LocalSceneSnapshot;

    const { container } = renderSignedInDialog({
      currentDocId: null,
      getLocalScene: () => localScene,
    });

    await waitFor(() => {
      expect(container.textContent).toContain("Save current canvas");
    });

    clickButtonByText(container, "Save current canvas");

    await waitFor(() => {
      expect(SyncClient.create).toHaveBeenCalledTimes(1);
    });
    expect(pushSpy).toHaveBeenCalledWith(
      localScene.elements,
      localScene.appState,
    );
    expect(saveFilesSpy).toHaveBeenCalledTimes(1);
  });

  it("opens version history and restores via inline confirmation", async () => {
    const onSyncNow = vi.fn().mockResolvedValue(undefined);
    const onToast = vi.fn();
    const onClose = vi.fn();

    const { container } = renderSignedInDialog({
      currentDocId: "doc-1",
      onSyncNow,
      onToast,
      onClose,
    });

    await waitFor(() => {
      expect(container.textContent).toContain("Architecture");
    });

    clickButtonByText(container, "History");

    await waitFor(() => {
      expect(SyncClient.revisions).toHaveBeenCalledWith("doc-1");
      expect(container.textContent).toContain("Revision #1");
    });

    clickButtonByText(container, "Restore");
    expect(container.textContent).toContain("Restore this version?");
    clickButtonByText(container, "Confirm");

    await waitFor(() => {
      expect(SyncClient.restore).toHaveBeenCalledWith("doc-1", 1);
      expect(onSyncNow).toHaveBeenCalledWith({ full: true, force: true });
    });
    expect(onToast).toHaveBeenCalledWith("Restored to revision #1");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
