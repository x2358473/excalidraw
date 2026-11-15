// Small formatting helpers shared by the views. They are pure (except for the
// locale read inside `t`) and therefore easy to unit-test.
import { t } from "./i18n";

export const bytes = (value) => {
  const units = ["B", "KB", "MB", "GB"];
  let n = Number(value) || 0;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
};

// Server-side action names -> message ids. Anything unknown is shown verbatim
// so a newly added server action still renders (just untranslated).
const ACTION_KEYS = {
  "admin.login": "audit.action.admin.login",
  "user.reset-password": "audit.action.user.resetPassword",
  "user.logout": "audit.action.user.logout",
  "user.set-role": "audit.action.user.setRole",
  "user.delete": "audit.action.user.delete",
  "doc.delete": "audit.action.doc.delete",
  "settings.registration": "audit.action.settings.registration",
  "invite.create": "audit.action.invite.create",
  "invite.revoke": "audit.action.invite.revoke",
  "user.register": "audit.action.user.register",
};

export const actionLabel = (action) => {
  const key = ACTION_KEYS[action];
  return key ? t(key) : action;
};

export const actionOptions = () =>
  Object.keys(ACTION_KEYS).map((action) => ({ value: action, label: actionLabel(action) }));

/** `{"via":"password"}` reads better as "方式=账号密码". */
export const formatDetail = (raw) => {
  if (!raw) {
    return "—";
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return String(raw);
  }

  if (!parsed || typeof parsed !== "object") {
    return String(raw);
  }

  return Object.entries(parsed)
    .map(([field, value]) => {
      const labelId = `audit.key.${field}`;
      const label = t(labelId);
      const token = typeof value === "boolean" ? (value ? "on" : "off") : String(value);
      const messageId = `audit.value.${field}.${token}`;
      const mapped = t(messageId);
      return `${label === labelId ? field : label}=${mapped === messageId ? token : mapped}`;
    })
    .join("  ");
};
