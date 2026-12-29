import { EditorJotaiProvider } from "@excalidraw/excalidraw/editor-jotai";
import { defaultLang } from "@excalidraw/excalidraw/i18n";
import { render } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { SyncBadge } from "../components/SyncBadge";
import { syncString } from "../data/sync/strings";

import type { SyncStateInfo } from "../data/sync/useDocSync";

const state = (overrides: Partial<SyncStateInfo> = {}): SyncStateInfo =>
  ({
    status: "idle",
    docId: "doc-1",
    error: null,
    conflicts: 0,
    ...overrides,
  } as SyncStateInfo);

const renderBadge = (
  props: Partial<React.ComponentProps<typeof SyncBadge>> = {},
) =>
  render(
    <EditorJotaiProvider>
      <SyncBadge state={state()} docName="Alpha" onOpen={() => {}} {...props} />
    </EditorJotaiProvider>,
  );

const badge = (container: HTMLElement) =>
  container.querySelector("button.SyncBadge") as HTMLButtonElement;

describe("SyncBadge", () => {
  it("shows the board name and no status while idle", () => {
    const { container } = renderBadge();
    const el = badge(container);
    expect(el.textContent).toContain("Alpha");
    expect(el.textContent).not.toContain(syncString(defaultLang.code, "error"));
    expect(el.getAttribute("title")).toBe(
      syncString(defaultLang.code, "openBoards"),
    );
    expect(el.classList.contains("SyncBadge--idle")).toBe(true);
    expect(el.classList.contains("SyncBadge--local")).toBe(false);
  });

  it("marks local-only mode when idle without a docId", () => {
    const { container } = renderBadge({
      docName: "",
      state: state({ status: "idle", docId: null }),
    });
    const el = badge(container);
    expect(el.classList.contains("SyncBadge--idle")).toBe(true);
    expect(el.classList.contains("SyncBadge--local")).toBe(true);
  });

  it("keeps the board name when a sync error happens", () => {
    const { container } = renderBadge({
      state: state({ status: "error", error: "request failed (500)" }),
    });
    const el = badge(container);
    // the raw backend message must not replace the board name
    expect(el.textContent).toContain("Alpha");
    expect(el.textContent).not.toContain("request failed");
    expect(el.textContent).toContain(syncString(defaultLang.code, "error"));
    expect(el.getAttribute("title")).toContain("request failed (500)");
    expect(el.classList.contains("SyncBadge--error")).toBe(true);
    expect(el.classList.contains("SyncBadge--local")).toBe(false);
  });

  it("falls back to a label when the board has no name yet", () => {
    const local = renderBadge({ docName: "" });
    expect(badge(local.container).textContent).toContain(
      syncString(defaultLang.code, "localOnly"),
    );
    local.unmount();

    const none = renderBadge({ docName: "", state: state({ docId: null }) });
    expect(badge(none.container).textContent).toContain(
      syncString(defaultLang.code, "boards"),
    );
  });

  it("opens the boards dialog on click", () => {
    const onOpen = vi.fn();
    const { container } = renderBadge({ onOpen });
    badge(container).click();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("doesn't repeat itself in the compact aria-label when there's no name", () => {
    const { container } = renderBadge({
      compact: true,
      docName: "",
      state: state({ docId: null }),
    });
    const label = badge(container).getAttribute("aria-label");
    expect(label).toBe(syncString(defaultLang.code, "openBoards"));
  });

  it("renders dot-only in compact (mobile) mode but stays accessible", () => {
    const { container } = renderBadge({ compact: true });
    const el = badge(container);
    expect(el.textContent).toBe("");
    expect(el.classList.contains("SyncBadge--compact")).toBe(true);
    expect(el.getAttribute("aria-label")).toContain("Alpha");
    expect(el.getAttribute("title")).toBe(
      syncString(defaultLang.code, "openBoards"),
    );
  });
});
