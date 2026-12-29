import { EditorJotaiProvider } from "@excalidraw/excalidraw/editor-jotai";
import { render, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { appJotaiStore, Provider } from "../app-jotai";
import { clearInviteFromLocation } from "../app_constants";
import { DocsDialogHost, docsDialogStateAtom } from "../components/DocsDialog";
import { syncAuthCheckedAtom, syncUserAtom } from "../data/sync/auth";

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

const renderHost = () =>
  render(
    <Provider store={appJotaiStore}>
      <EditorJotaiProvider>
        <DocsDialogHost currentDocId={null} />
      </EditorJotaiProvider>
    </Provider>,
  );

describe("DocsDialogHost invite flow", () => {
  beforeEach(() => {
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
