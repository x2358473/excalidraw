/**
 * The sync UI is app-level (not part of the published package), and its copy
 * isn't in the Crowdin-managed locales on purpose — keeping it here means a
 * locale refresh can never drop these strings.
 *
 * Falls back to English for every language we don't translate yet.
 */
export const SYNC_STRING_KEYS = [
  "boards",
  "localOnly",
  "pulling",
  "pushing",
  "offline",
  "error",
  "openBoards",
  "conflicts",
  "sidebarCommentsEmpty",
  "sidebarPresentationEmpty",
  "dialogTitle",
  "newBoard",
  "searchPlaceholder",
  "exit",
  "rename",
  "remove",
  "loading",
  "checkingAuth",
  "emptyHint",
  "defaultBoardName",
  "meta",
  "justNow",
  "minutesAgo",
  "hoursAgo",
  "daysAgo",
  "authLoginTitle",
  "authRegisterTitle",
  "email",
  "password",
  "invite",
  "invitePlaceholder",
  "busy",
  "submitLogin",
  "submitRegister",
  "switchToRegister",
  "switchToLogin",
  "errInvalidCredentials",
  "errEmailTaken",
  "errWeakPassword",
  "errInvalidInvite",
  "errRegistrationClosed",
  "errNetwork",
  "loadFailed",
  "createFailed",
  "renameFailed",
  "deleteFailed",
  "renamePrompt",
  "deleteConfirm",
] as const;

export type SyncStringKey = typeof SYNC_STRING_KEYS[number];

const en: Record<SyncStringKey, (n?: string | number) => string> = {
  boards: () => "My boards",
  localOnly: () => "Local only",
  pulling: () => "Loading…",
  pushing: () => "Saving…",
  offline: () => "Offline — will retry",
  error: () => "Sync failed",
  openBoards: () => "My boards",
  conflicts: (n) => `${n} element(s) were overwritten by a newer version`,
  sidebarCommentsEmpty: () => "Comments aren't available in this build.",
  sidebarPresentationEmpty: () =>
    "Presentation mode isn't available in this build.",
  dialogTitle: () => "My boards",
  newBoard: () => "New board",
  searchPlaceholder: () => "Search by name…",
  exit: () => "Sign out",
  rename: () => "Rename",
  remove: () => "Delete",
  loading: () => "Loading…",
  checkingAuth: () => "Checking sign-in…",
  emptyHint: () =>
    "No boards yet. Create one, or just keep drawing on this page — without a board, everything stays in this browser only.",
  defaultBoardName: (date) => `Board ${date}`,
  meta: (n) => `${n} element(s)`,
  justNow: () => "just now",
  minutesAgo: (n) => `${n} min ago`,
  hoursAgo: (n) => `${n} h ago`,
  daysAgo: (n) => `${n} d ago`,
  authLoginTitle: () => "Sign in to sync across devices",
  authRegisterTitle: () => "Create an account",
  email: () => "Email",
  password: () => "Password",
  invite: () => "Invite code",
  invitePlaceholder: () => "ABCD-EFGH-JKLM — ask an admin",
  busy: () => "Please wait…",
  submitLogin: () => "Sign in",
  submitRegister: () => "Sign up",
  switchToRegister: () => "No account? Sign up",
  switchToLogin: () => "Already have an account? Sign in",
  errInvalidCredentials: () => "Wrong email or password",
  errEmailTaken: () => "That email is already registered",
  errWeakPassword: () => "Password must be at least 8 characters",
  errInvalidInvite: () =>
    "That invite code is no longer valid — ask an admin for a new one",
  errRegistrationClosed: () => "Sign-up is closed on this server",
  errNetwork: () => "Can't reach the sync server (check VITE_APP_SYNC_URL)",
  loadFailed: () => "Failed to load boards",
  createFailed: () => "Failed to create the board",
  renameFailed: () => "Failed to rename the board",
  deleteFailed: () => "Failed to delete the board",
  renamePrompt: () => "Rename board",
  deleteConfirm: (name) => `Delete "${name}"? This can't be undone.`,
};

const zh: Record<SyncStringKey, (n?: string | number) => string> = {
  boards: () => "我的画板",
  localOnly: () => "本地模式",
  pulling: () => "加载中…",
  pushing: () => "保存中…",
  offline: () => "离线，稍后重试",
  error: () => "同步出错",
  openBoards: () => "我的画板",
  conflicts: (n) => `有 ${n} 个元素被其它设备的新版本覆盖`,
  sidebarCommentsEmpty: () => "当前版本未启用评论功能。",
  sidebarPresentationEmpty: () => "当前版本未启用演示模式。",
  dialogTitle: () => "我的画板",
  newBoard: () => "新建画板",
  searchPlaceholder: () => "搜索名称…",
  exit: () => "退出",
  rename: () => "改名",
  remove: () => "删除",
  loading: () => "加载中…",
  checkingAuth: () => "检查登录状态…",
  emptyHint: () =>
    "还没有画板。点「新建画板」开始，或直接在此页面继续画——未登录/未指定画板时，内容只保存在当前浏览器。",
  defaultBoardName: (date) => `画板 ${date}`,
  meta: (n) => `${n} 个元素`,
  justNow: () => "刚刚",
  minutesAgo: (n) => `${n} 分钟前`,
  hoursAgo: (n) => `${n} 小时前`,
  daysAgo: (n) => `${n} 天前`,
  authLoginTitle: () => "登录以跨设备同步",
  authRegisterTitle: () => "创建账号",
  email: () => "邮箱",
  password: () => "密码",
  invite: () => "邀请码",
  invitePlaceholder: () => "ABCD-EFGH-JKLM，向管理员索取",
  busy: () => "请稍候…",
  submitLogin: () => "登录",
  submitRegister: () => "注册并登录",
  switchToRegister: () => "还没有账号？注册",
  switchToLogin: () => "已有账号？登录",
  errInvalidCredentials: () => "邮箱或密码不正确",
  errEmailTaken: () => "该邮箱已注册",
  errWeakPassword: () => "密码至少 8 位",
  errInvalidInvite: () => "邀请码无效或已用尽，请向管理员索取新的邀请码",
  errRegistrationClosed: () => "本服务已关闭注册",
  errNetwork: () => "无法连接到同步服务，请检查 VITE_APP_SYNC_URL",
  loadFailed: () => "加载失败",
  createFailed: () => "创建失败",
  renameFailed: () => "重命名失败",
  deleteFailed: () => "删除失败",
  renamePrompt: () => "重命名画板",
  deleteConfirm: (name) => `删除「${name}」？该操作不可撤销。`,
};

const isZh = (language: string | undefined) =>
  !!language && language.toLowerCase().startsWith("zh");

export const syncString = (
  language: string | undefined,
  key: SyncStringKey,
  arg?: string | number,
) => (isZh(language) ? zh : en)[key](arg);

/** relative time, localized — falls back to an absolute date past a week */
export const syncTimeAgo = (
  language: string | undefined,
  timestamp: number,
) => {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) {
    return syncString(language, "justNow");
  }
  if (diff < 3_600_000) {
    return syncString(language, "minutesAgo", Math.floor(diff / 60_000));
  }
  if (diff < 86_400_000) {
    return syncString(language, "hoursAgo", Math.floor(diff / 3_600_000));
  }
  if (diff < 7 * 86_400_000) {
    return syncString(language, "daysAgo", Math.floor(diff / 86_400_000));
  }
  return new Date(timestamp).toLocaleDateString(
    isZh(language) ? "zh-CN" : "en-US",
  );
};
