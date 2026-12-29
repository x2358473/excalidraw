import React from "react";

import { useI18n } from "@excalidraw/excalidraw/i18n";

import { syncString } from "../data/sync/strings";

import type { SyncStateInfo } from "../data/sync/useDocSync";

/**
 * The board name is always what we show — the sync state only decorates it, so
 * a network error never hides which board you're looking at.
 */
const statusLabel = (
  state: SyncStateInfo,
  language: string | undefined,
): string | null => {
  switch (state.status) {
    case "pulling":
      return syncString(language, "pulling");
    case "pushing":
      return syncString(language, "pushing");
    case "offline":
      return syncString(language, "offline");
    case "error":
      return syncString(language, "error");
    default:
      return null;
  }
};

/** small pill in the top-right corner, opens the boards dialog on click */
export const SyncBadge: React.FC<{
  state: SyncStateInfo;
  docName: string;
  onOpen: () => void;
  /** mobile: the top bar is tiny, so show the dot only */
  compact?: boolean;
}> = ({ state, docName, onOpen, compact = false }) => {
  const { langCode } = useI18n();
  const status = statusLabel(state, langCode);
  const isLocal = state.status === "idle" && !state.docId;
  const name =
    docName || syncString(langCode, state.docId ? "localOnly" : "boards");

  // the raw error only ever goes into the tooltip — it's a backend string and
  // not something to show in place of the board name
  const title = state.error
    ? `${syncString(langCode, "error")}: ${state.error}`
    : state.conflicts
    ? syncString(langCode, "conflicts", state.conflicts)
    : syncString(langCode, "openBoards");

  return (
    <button
      type="button"
      className={`SyncBadge SyncBadge--${state.status}${
        isLocal ? " SyncBadge--local" : ""
      }${compact ? " SyncBadge--compact" : ""}`}
      onClick={onOpen}
      title={title}
      aria-label={
        compact ? (name === title ? title : `${title} — ${name}`) : undefined
      }
    >
      <span className="SyncBadge__dot" />
      {compact ? null : (
        <>
          <span className="SyncBadge__name">{name}</span>
          {status && <span className="SyncBadge__status">{status}</span>}
        </>
      )}
    </button>
  );
};
