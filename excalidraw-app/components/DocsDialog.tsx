import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { atom, useAtom, useAtomValue } from "../app-jotai";
import {
  clearInviteFromLocation,
  docUrl,
  readInviteFromLocation,
} from "../app_constants";

import { SyncError, fetchImageObjectUrl } from "../data/sync/api";
import {
  login,
  logout,
  refreshSession,
  register,
  syncAuthCheckedAtom,
  syncUserAtom,
} from "../data/sync/auth";
import { SyncClient } from "../data/sync/SyncClient";
import { syncString, syncTimeAgo } from "../data/sync/strings";

import "./DocsDialog.scss";

import type { DocSummary } from "../data/sync/SyncClient";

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
    return <div className="DocsDialog__thumb DocsDialog__thumb--empty" />;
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
// document list
// ---------------------------------------------------------------------------
const DocList: React.FC<{
  onClose: () => void;
  currentDocId: string | null;
  onDocRenamed?: (docId: string, name: string) => void;
}> = ({ onClose, currentDocId, onDocRenamed }) => {
  const { langCode } = useI18n();
  const user = useAtomValue(syncUserAtom);
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef(0);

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

  const renameDoc = async (doc: DocSummary) => {
    const name = window.prompt(syncString(langCode, "renamePrompt"), doc.name);
    if (!name || name === doc.name) {
      return;
    }
    try {
      await SyncClient.rename(doc.id, name);
      onDocRenamed?.(doc.id, name);
      await load(query.trim());
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "renameFailed"));
    }
  };

  const removeDoc = async (doc: DocSummary) => {
    if (!window.confirm(syncString(langCode, "deleteConfirm", doc.name))) {
      return;
    }
    try {
      await SyncClient.remove(doc.id);
      if (doc.id === currentDocId) {
        window.location.href = docUrl(null);
        return;
      }
      await load(query.trim());
    } catch (caught: any) {
      setError(caught?.message || syncString(langCode, "deleteFailed"));
    }
  };

  return (
    <div className="DocsDialog__list">
      <div className="DocsDialog__toolbar">
        <button
          className="DocsDialog__primary"
          onClick={createDoc}
          disabled={busy}
        >
          {syncString(langCode, "newBoard")}
        </button>
        <input
          className="DocsDialog__search"
          placeholder={syncString(langCode, "searchPlaceholder")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          className="DocsDialog__link"
          onClick={() => {
            void logout().then(onClose);
          }}
          title={user?.email}
        >
          {syncString(langCode, "exit")}
        </button>
      </div>

      {error && <div className="DocsDialog__error">{error}</div>}

      {docs === null && (
        <div className="DocsDialog__hint">
          {syncString(langCode, "loading")}
        </div>
      )}
      {docs?.length === 0 && (
        <div className="DocsDialog__hint">
          {syncString(langCode, "emptyHint")}
        </div>
      )}

      <div className="DocsDialog__grid">
        {docs?.map((doc) => (
          <div
            key={doc.id}
            className={
              doc.id === currentDocId
                ? "DocsDialog__card DocsDialog__card--active"
                : "DocsDialog__card"
            }
          >
            <button
              className="DocsDialog__cardMain"
              onClick={() => {
                window.location.href = docUrl(doc.id);
              }}
            >
              <Thumb docId={doc.id} hasThumb={doc.hasThumb} />
              <div className="DocsDialog__cardTitle">{doc.name}</div>
              <div className="DocsDialog__cardMeta">
                {syncString(langCode, "meta", doc.elementCount)} ·{" "}
                {syncTimeAgo(langCode, doc.updatedAt)}
              </div>
            </button>
            <div className="DocsDialog__cardActions">
              <button onClick={() => void renameDoc(doc)}>
                {syncString(langCode, "rename")}
              </button>
              <button onClick={() => void removeDoc(doc)}>
                {syncString(langCode, "remove")}
              </button>
            </div>
          </div>
        ))}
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
}> = ({ currentDocId, onClose, onDocRenamed }) => {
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
      />
    );
  }, [checked, user, currentDocId, onClose, onDocRenamed, langCode]);

  return (
    <Dialog
      size="wide"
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
}> = ({ currentDocId, onDocRenamed }) => {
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
    />
  );
};
