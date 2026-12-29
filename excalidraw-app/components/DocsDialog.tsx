import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/element/types";

import { atom, useAtom, useAtomValue } from "../app-jotai";
import {
  clearInviteFromLocation,
  docUrl,
  readInviteFromLocation,
} from "../app_constants";

import { SyncError, fetchImageObjectUrl } from "../data/sync/api";
import {
  changePassword,
  login,
  logout,
  logoutAll,
  refreshSession,
  register,
  syncAuthCheckedAtom,
  syncUserAtom,
} from "../data/sync/auth";
import { SyncClient } from "../data/sync/SyncClient";
import { SyncFileManager } from "../data/sync/SyncFileManager";
import { syncString, syncTimeAgo } from "../data/sync/strings";

import "./DocsDialog.scss";

import type { DocSummary } from "../data/sync/SyncClient";

export type LocalSceneSnapshot = {
  elements: readonly OrderedExcalidrawElement[];
  appState: AppState;
  files: BinaryFiles;
};

export const docsDialogStateAtom = atom(false);

/** thumbnail is fetched with credentials and turned into an object URL */
const Thumb: React.FC<{ docId: string; hasThumb: boolean }> = ({
  docId,
  hasThumb,
}) => {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!hasThumb) {
      return;
    }
    let url: string | null = null;
    let cancelled = false;
    void fetchImageObjectUrl(SyncClient.thumbUrl(docId)).then((objectUrl) => {
      if (cancelled) {
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
        }
        return;
      }
      url = objectUrl;
      setSrc(objectUrl);
    });
    return () => {
      cancelled = true;
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [docId, hasThumb]);

  if (!src) {
    return (
      <div className="DocsDialog__thumb DocsDialog__thumb--empty" aria-hidden>
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none">
          <rect
            x="3"
            y="4"
            width="18"
            height="16"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path
            d="M7 15l3.5-3.5L13 14l2.5-2.5L18 14"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" />
        </svg>
      </div>
    );
  }
  return <img className="DocsDialog__thumb" src={src} alt="" />;
};

// ---------------------------------------------------------------------------
// auth form
// ---------------------------------------------------------------------------
const AuthForm: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { langCode } = useI18n();
  const [mode, setMode] = useState<"login" | "register">(() =>
    readInviteFromLocation() ? "register" : "login",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState(readInviteFromLocation);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") {
        await login(email, password);
      } else {
        await register(email, password, invite);
        clearInviteFromLocation();
      }
      onDone();
    } catch (caught: any) {
      setError(
        caught instanceof SyncError
          ? caught.code === "invalid_credentials"
            ? syncString(langCode, "errInvalidCredentials")
            : caught.code === "email_taken"
            ? syncString(langCode, "errEmailTaken")
            : caught.code === "weak_password"
            ? syncString(langCode, "errWeakPassword")
            : caught.code === "invalid_invite"
            ? syncString(langCode, "errInvalidInvite")
            : caught.code === "registration_closed"
            ? syncString(langCode, "errRegistrationClosed")
            : caught.message
          : syncString(langCode, "errNetwork"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="DocsDialog__auth" onSubmit={submit}>
      <div className="DocsDialog__sectionTitle">
        {syncString(
          langCode,
          mode === "login" ? "authLoginTitle" : "authRegisterTitle",
        )}
      </div>
      <div className="DocsDialog__subtitle">
        {syncString(langCode, "authSubtitle")}
      </div>

      <label className="DocsDialog__field">
        <span>{syncString(langCode, "email")}</span>
        <input
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </label>

      <label className="DocsDialog__field">
        <span>{syncString(langCode, "password")}</span>
        <input
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          minLength={8}
          required
        />
      </label>

      {mode === "register" && (
        <label className="DocsDialog__field">
          <span>{syncString(langCode, "invite")}</span>
          <input
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={invite}
            onChange={(event) => setInvite(event.target.value)}
            placeholder={syncString(langCode, "invitePlaceholder")}
            required
          />
        </label>
      )}

      {error && <div className="DocsDialog__error">{error}</div>}

      <button className="DocsDialog__primary" type="submit" disabled={busy}>
        {busy
          ? syncString(langCode, "busy")
          : syncString(
              langCode,
              mode === "login" ? "submitLogin" : "submitRegister",
            )}
      </button>

      <button
        type="button"
        className="DocsDialog__link"
        onClick={() => {
          setMode(mode === "login" ? "register" : "login");
          setError(null);
        }}
      >
        {syncString(
          langCode,
          mode === "login" ? "switchToRegister" : "switchToLogin",
        )}
      </button>
    </form>
  );
};

// ---------------------------------------------------------------------------
// password change sub-view
// ---------------------------------------------------------------------------
const PasswordView: React.FC<{
  onBack: () => void;
  onToast?: (message: string) => void;
}> = ({ onBack, onToast }) => {
  const { langCode } = useI18n();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (next.length < 8) {
      setError(syncString(langCode, "errWeakPassword"));
      return;
    }
    if (next !== confirm) {
      setError(syncString(langCode, "errPasswordMismatch"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      onToast?.(syncString(langCode, "passwordChangedToast"));
      onBack();
    } catch (caught: any) {
      setError(
        caught instanceof SyncError
          ? caught.code === "invalid_credentials"
            ? syncString(langCode, "errInvalidCredentials")
            : caught.code === "weak_password"
            ? syncString(langCode, "errWeakPassword")
            : caught.message
          : syncString(langCode, "errNetwork"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="DocsDialog__history">
      <div className="DocsDialog__historyHeader">
        <button type="button" className="DocsDialog__link" onClick={onBack}>
          {syncString(langCode, "backToBoards")}
        </button>
        <div className="DocsDialog__sectionTitle">
          {syncString(langCode, "changePasswordTitle")}
        </div>
      </div>

      <form className="DocsDialog__auth" onSubmit={submit}>
        <label className="DocsDialog__field">
          <span>{syncString(langCode, "currentPassword")}</span>
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
            required
          />
        </label>

        <label className="DocsDialog__field">
          <span>{syncString(langCode, "newPassword")}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(event) => setNext(event.target.value)}
            minLength={8}
            required
          />
        </label>

        <label className="DocsDialog__field">
          <span>{syncString(langCode, "confirmNewPassword")}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            minLength={8}
            required
          />
        </label>

        {error && <div className="DocsDialog__error">{error}</div>}

        <button className="DocsDialog__primary" type="submit" disabled={busy}>
          {busy ? syncString(langCode, "busy") : syncString(langCode, "save")}
        </button>
      </form>
    </div>
  );
};

// ---------------------------------------------------------------------------
// version history sub-view
// ---------------------------------------------------------------------------
const HistoryView: React.FC<{
  doc: DocSummary;
  isCurrent: boolean;
  onBack: () => void;
  onClose: () => void;
  onSyncNow?: (options?: { full?: boolean; force?: boolean }) => Promise<void>;
  onToast?: (message: string) => void;
}> = ({ doc, isCurrent, onBack, onClose, onSyncNow, onToast }) => {
  const { langCode } = useI18n();
  const [revs, setRevs] = useState<Array<{
    rev: number;
    createdAt: number;
  }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRev, setConfirmRev] = useState<number | null>(null);
  const [restoringRev, setRestoringRev] = useState<number | null>(null);

  const loadRevs = useCallback(async () => {
    try {
      const list = await SyncClient.revisions(doc.id);
      setRevs(list);
      setError(null);
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "loadFailed"));
    }
  }, [doc.id, langCode]);

  useEffect(() => {
    void loadRevs();
  }, [loadRevs]);

  const doRestore = async (rev: number) => {
    setRestoringRev(rev);
    setError(null);
    try {
      await SyncClient.restore(doc.id, rev);
      setConfirmRev(null);
      if (isCurrent && onSyncNow) {
        await onSyncNow({ full: true, force: true });
        onToast?.(syncString(langCode, "restoredToast", rev));
        onClose();
        return;
      }
      onToast?.(syncString(langCode, "restoredToast", rev));
      await loadRevs();
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "restoreFailed"));
    } finally {
      setRestoringRev(null);
    }
  };

  return (
    <div className="DocsDialog__history">
      <div className="DocsDialog__historyHeader">
        <button type="button" className="DocsDialog__link" onClick={onBack}>
          {syncString(langCode, "backToBoards")}
        </button>
        <div className="DocsDialog__sectionTitle">
          {syncString(langCode, "historyTitle", doc.name)}
        </div>
      </div>

      {error && <div className="DocsDialog__error">{error}</div>}

      {revs === null && !error && (
        <div className="DocsDialog__hint">
          {syncString(langCode, "loading")}
        </div>
      )}

      {revs?.length === 0 && (
        <div className="DocsDialog__hint">
          {syncString(langCode, "historyEmpty")}
        </div>
      )}

      {revs && revs.length > 0 && (
        <div className="DocsDialog__revList">
          {revs.map((item) => (
            <div key={item.rev} className="DocsDialog__revRow">
              <div className="DocsDialog__revMeta">
                <strong>{syncString(langCode, "revLabel", item.rev)}</strong>
                <span>
                  {new Date(item.createdAt).toLocaleString()} ·{" "}
                  {syncTimeAgo(langCode, item.createdAt)}
                </span>
              </div>
              {confirmRev === item.rev ? (
                <div className="DocsDialog__confirmRow">
                  <span>{syncString(langCode, "confirmRestore")}</span>
                  <button
                    type="button"
                    className="DocsDialog__dangerBtn"
                    disabled={restoringRev !== null}
                    onClick={() => void doRestore(item.rev)}
                  >
                    {restoringRev === item.rev
                      ? syncString(langCode, "restoring")
                      : syncString(langCode, "confirm")}
                  </button>
                  <button
                    type="button"
                    className="DocsDialog__link"
                    disabled={restoringRev !== null}
                    onClick={() => setConfirmRev(null)}
                  >
                    {syncString(langCode, "cancel")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="DocsDialog__secondary"
                  disabled={restoringRev !== null}
                  onClick={() => setConfirmRev(item.rev)}
                >
                  {syncString(langCode, "restore")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// document list
// ---------------------------------------------------------------------------
const DocList: React.FC<{
  onClose: () => void;
  currentDocId: string | null;
  onDocRenamed?: (docId: string, name: string) => void;
  getLocalScene?: () => LocalSceneSnapshot | null;
  onSyncNow?: (options?: { full?: boolean; force?: boolean }) => Promise<void>;
  onToast?: (message: string) => void;
}> = ({
  onClose,
  currentDocId,
  onDocRenamed,
  getLocalScene,
  onSyncNow,
  onToast,
}) => {
  const { langCode } = useI18n();
  const user = useAtomValue(syncUserAtom);
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"updated" | "name">("updated");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [menuDocId, setMenuDocId] = useState<string | null>(null);
  const [historyDoc, setHistoryDoc] = useState<DocSummary | null>(null);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const searchRef = useRef(0);

  const localScene = currentDocId === null ? getLocalScene?.() ?? null : null;

  const sortedDocs = useMemo(() => {
    if (!docs) {
      return null;
    }
    const copy = [...docs];
    if (sortBy === "name") {
      copy.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      copy.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return copy;
  }, [docs, sortBy]);

  useEffect(() => {
    if (!menuDocId) {
      return;
    }
    const closeMenu = () => setMenuDocId(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuDocId(null);
      }
    };
    document.addEventListener("click", closeMenu);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", closeMenu);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuDocId]);

  const load = useCallback(
    async (search: string) => {
      const ticket = ++searchRef.current;
      try {
        const result = await SyncClient.list(search);
        if (ticket === searchRef.current) {
          setDocs(result);
          setError(null);
        }
      } catch (caught: any) {
        if (ticket === searchRef.current) {
          setError(caught?.message || syncString(langCode, "loadFailed"));
        }
      }
    },
    [langCode],
  );

  useEffect(() => {
    void load("");
  }, [load]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(query.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, load]);

  const createDoc = async () => {
    setBusy(true);
    try {
      const doc = await SyncClient.create(
        syncString(
          langCode,
          "defaultBoardName",
          new Date().toLocaleDateString(),
        ),
      );
      window.location.href = docUrl(doc.id);
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "createFailed"));
      setBusy(false);
    }
  };

  const migrateLocalBoard = async () => {
    if (!localScene) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const doc = await SyncClient.create(
        syncString(
          langCode,
          "defaultBoardName",
          new Date().toLocaleDateString(),
        ),
      );
      const client = new SyncClient(doc.id);
      await client.push(localScene.elements, localScene.appState);
      await new SyncFileManager(doc.id).saveFiles({
        elements: localScene.elements,
        files: localScene.files,
      });
      await client
        .uploadThumbnail(
          localScene.elements,
          localScene.appState,
          localScene.files,
        )
        .catch(() => undefined);
      window.location.href = docUrl(doc.id);
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "createFailed"));
      setBusy(false);
    }
  };

  const triggerSyncNow = async () => {
    if (!onSyncNow || syncing) {
      return;
    }
    setSyncing(true);
    try {
      await onSyncNow({ force: true });
      onToast?.(syncString(langCode, "syncDoneToast"));
      await load(query.trim());
    } finally {
      setSyncing(false);
    }
  };

  const startRename = (doc: DocSummary) => {
    setDeletingId(null);
    setRenamingId(doc.id);
    setRenameValue(doc.name);
  };

  const submitRename = async (doc: DocSummary) => {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === doc.name) {
      setRenamingId(null);
      return;
    }
    try {
      await SyncClient.rename(doc.id, trimmed);
      onDocRenamed?.(doc.id, trimmed);
      setRenamingId(null);
      await load(query.trim());
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "renameFailed"));
    }
  };

  const confirmRemove = async (doc: DocSummary) => {
    try {
      await SyncClient.remove(doc.id);
      setDeletingId(null);
      if (doc.id === currentDocId) {
        window.location.href = docUrl(null);
        return;
      }
      await load(query.trim());
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "deleteFailed"));
    }
  };

  const duplicateDoc = async (doc: DocSummary) => {
    setBusy(true);
    setError(null);
    try {
      const source = await new SyncClient(doc.id).pull(0);
      const created = await SyncClient.create(
        syncString(langCode, "duplicateCopySuffix", doc.name),
      );
      const activeElements = source.elements.filter((el) => !el.isDeleted);
      if (activeElements.length > 0 || source.appState) {
        await new SyncClient(created.id).push(
          activeElements,
          source.appState as AppState,
        );
      }
      if (source.files.length > 0) {
        const srcFiles = new SyncFileManager(doc.id);
        const { loadedFiles } = await srcFiles.getFiles(
          source.files.map((file) => file.id as any),
        );
        if (loadedFiles.length > 0) {
          const filesMap: BinaryFiles = {};
          for (const file of loadedFiles) {
            filesMap[file.id] = file;
          }
          await new SyncFileManager(created.id).saveFiles({
            elements: activeElements,
            files: filesMap,
          });
        }
      }
      onToast?.(syncString(langCode, "duplicatedToast"));
      await load(query.trim());
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "duplicateFailed"));
    } finally {
      setBusy(false);
    }
  };

  if (showPasswordForm) {
    return (
      <PasswordView
        onBack={() => setShowPasswordForm(false)}
        onToast={onToast}
      />
    );
  }

  if (historyDoc) {
    return (
      <HistoryView
        doc={historyDoc}
        isCurrent={historyDoc.id === currentDocId}
        onBack={() => setHistoryDoc(null)}
        onClose={onClose}
        onSyncNow={onSyncNow}
        onToast={onToast}
      />
    );
  }

  return (
    <div className="DocsDialog__list">
      <div className="DocsDialog__accountBar">
        <span className="DocsDialog__accountEmail">{user?.email}</span>
        <div className="DocsDialog__accountActions">
          <button
            type="button"
            className="DocsDialog__link"
            onClick={() => setShowPasswordForm(true)}
          >
            {syncString(langCode, "changePassword")}
          </button>
          <button
            type="button"
            className="DocsDialog__link"
            onClick={() => {
              void logoutAll().then(onClose);
            }}
          >
            {syncString(langCode, "logoutAll")}
          </button>
          <button
            type="button"
            className="DocsDialog__link"
            onClick={() => {
              void logout().then(onClose);
            }}
          >
            {syncString(langCode, "exit")}
          </button>
        </div>
      </div>

      <div className="DocsDialog__toolbar">
        <button
          className="DocsDialog__primary"
          onClick={() => void createDoc()}
          disabled={busy}
        >
          {syncString(langCode, "newBoard")}
        </button>
        {localScene && (
          <button
            type="button"
            className="DocsDialog__secondary"
            onClick={() => void migrateLocalBoard()}
            disabled={busy}
          >
            {syncString(langCode, "saveLocalBoard")}
          </button>
        )}
        {currentDocId !== null && onSyncNow && (
          <button
            type="button"
            className="DocsDialog__secondary"
            onClick={() => void triggerSyncNow()}
            disabled={syncing || busy}
          >
            {syncString(langCode, "syncNow")}
          </button>
        )}
        <input
          className="DocsDialog__search"
          placeholder={syncString(langCode, "searchPlaceholder")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          className="DocsDialog__sort"
          aria-label="Sort boards"
          value={sortBy}
          onChange={(event) =>
            setSortBy(event.target.value === "name" ? "name" : "updated")
          }
        >
          <option value="updated">{syncString(langCode, "sortUpdated")}</option>
          <option value="name">{syncString(langCode, "sortName")}</option>
        </select>
      </div>

      {error && <div className="DocsDialog__error">{error}</div>}

      {sortedDocs === null && (
        <div className="DocsDialog__hint">
          {syncString(langCode, "loading")}
        </div>
      )}
      {sortedDocs?.length === 0 && (
        <div className="DocsDialog__hint">
          {syncString(langCode, "emptyHint")}
        </div>
      )}

      <div className="DocsDialog__grid">
        {sortedDocs?.map((doc) => {
          const isCurrent = doc.id === currentDocId;
          const isRenaming = renamingId === doc.id;
          const isDeleting = deletingId === doc.id;
          const isMenuOpen = menuDocId === doc.id;

          return (
            <div
              key={doc.id}
              className={
                isCurrent
                  ? "DocsDialog__card DocsDialog__card--active"
                  : "DocsDialog__card"
              }
            >
              <button
                type="button"
                className="DocsDialog__cardMain"
                onClick={() => {
                  if (isCurrent) {
                    onClose();
                    return;
                  }
                  window.location.href = docUrl(doc.id);
                }}
              >
                <div className="DocsDialog__thumbWrap">
                  <Thumb docId={doc.id} hasThumb={doc.hasThumb} />
                  {isCurrent && (
                    <span className="DocsDialog__activeTag">
                      {syncString(langCode, "currentBoard")}
                    </span>
                  )}
                </div>
              </button>

              {isRenaming ? (
                <form
                  className="DocsDialog__renameForm"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitRename(doc);
                  }}
                >
                  <input
                    type="text"
                    autoFocus
                    value={renameValue}
                    onChange={(event) => setRenameValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setRenamingId(null);
                      }
                    }}
                  />
                  <div className="DocsDialog__renameActions">
                    <button type="submit" className="DocsDialog__link">
                      {syncString(langCode, "save")}
                    </button>
                    <button
                      type="button"
                      className="DocsDialog__link"
                      onClick={() => setRenamingId(null)}
                    >
                      {syncString(langCode, "cancel")}
                    </button>
                  </div>
                </form>
              ) : isDeleting ? (
                <div className="DocsDialog__confirmRow">
                  <span>{syncString(langCode, "confirmDelete")}</span>
                  <button
                    type="button"
                    className="DocsDialog__dangerBtn"
                    onClick={() => void confirmRemove(doc)}
                  >
                    {syncString(langCode, "confirm")}
                  </button>
                  <button
                    type="button"
                    className="DocsDialog__link"
                    onClick={() => setDeletingId(null)}
                  >
                    {syncString(langCode, "cancel")}
                  </button>
                </div>
              ) : (
                <div className="DocsDialog__cardFooter">
                  <div className="DocsDialog__cardInfo">
                    <div className="DocsDialog__cardTitle">{doc.name}</div>
                    <div className="DocsDialog__cardMeta">
                      {syncString(langCode, "meta", doc.elementCount)} ·{" "}
                      {syncTimeAgo(langCode, doc.updatedAt)}
                    </div>
                  </div>
                  <div
                    className="DocsDialog__menuWrap"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="DocsDialog__moreBtn"
                      aria-label={syncString(langCode, "moreActions")}
                      aria-expanded={isMenuOpen}
                      onClick={() => setMenuDocId(isMenuOpen ? null : doc.id)}
                    >
                      ⋯
                    </button>
                    {isMenuOpen && (
                      <div className="DocsDialog__menu" role="menu">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuDocId(null);
                            startRename(doc);
                          }}
                        >
                          {syncString(langCode, "rename")}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy}
                          onClick={() => {
                            setMenuDocId(null);
                            void duplicateDoc(doc);
                          }}
                        >
                          {syncString(langCode, "duplicate")}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuDocId(null);
                            setDeletingId(null);
                            setRenamingId(null);
                            setHistoryDoc(doc);
                          }}
                        >
                          {syncString(langCode, "history")}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="DocsDialog__menuDanger"
                          onClick={() => {
                            setMenuDocId(null);
                            setRenamingId(null);
                            setDeletingId(doc.id);
                          }}
                        >
                          {syncString(langCode, "remove")}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// dialog shell
// ---------------------------------------------------------------------------
export const DocsDialog: React.FC<{
  currentDocId: string | null;
  onClose: () => void;
  onDocRenamed?: (docId: string, name: string) => void;
  getLocalScene?: () => LocalSceneSnapshot | null;
  onSyncNow?: (options?: { full?: boolean; force?: boolean }) => Promise<void>;
  onToast?: (message: string) => void;
}> = ({
  currentDocId,
  onClose,
  onDocRenamed,
  getLocalScene,
  onSyncNow,
  onToast,
}) => {
  const { langCode } = useI18n();
  const user = useAtomValue(syncUserAtom);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    void refreshSession().finally(() => setChecked(true));
  }, []);

  const body = useMemo(() => {
    if (!checked) {
      return (
        <div className="DocsDialog__hint">
          {syncString(langCode, "checkingAuth")}
        </div>
      );
    }
    if (!user) {
      return <AuthForm onDone={() => setChecked(true)} />;
    }
    return (
      <DocList
        onClose={onClose}
        currentDocId={currentDocId}
        onDocRenamed={onDocRenamed}
        getLocalScene={getLocalScene}
        onSyncNow={onSyncNow}
        onToast={onToast}
      />
    );
  }, [
    checked,
    user,
    currentDocId,
    onClose,
    onDocRenamed,
    getLocalScene,
    onSyncNow,
    onToast,
    langCode,
  ]);

  return (
    <Dialog
      size={user ? "wide" : "small"}
      onCloseRequest={onClose}
      title={syncString(langCode, "dialogTitle")}
    >
      <div className="DocsDialog">{body}</div>
    </Dialog>
  );
};

export const DocsDialogHost: React.FC<{
  currentDocId: string | null;
  onDocRenamed?: (docId: string, name: string) => void;
  getLocalScene?: () => LocalSceneSnapshot | null;
  onSyncNow?: (options?: { full?: boolean; force?: boolean }) => Promise<void>;
  onToast?: (message: string) => void;
}> = ({ currentDocId, onDocRenamed, getLocalScene, onSyncNow, onToast }) => {
  const [open, setOpen] = useAtom(docsDialogStateAtom);
  const authChecked = useAtomValue(syncAuthCheckedAtom);
  const user = useAtomValue(syncUserAtom);
  const autoOpenedInviteRef = useRef(false);

  useEffect(() => {
    if (
      authChecked &&
      !user &&
      !autoOpenedInviteRef.current &&
      readInviteFromLocation()
    ) {
      autoOpenedInviteRef.current = true;
      setOpen(true);
    }
  }, [authChecked, user, setOpen]);

  if (!open) {
    return null;
  }
  return (
    <DocsDialog
      currentDocId={currentDocId}
      onClose={() => setOpen(false)}
      onDocRenamed={onDocRenamed}
      getLocalScene={getLocalScene}
      onSyncNow={onSyncNow}
      onToast={onToast}
    />
  );
};
