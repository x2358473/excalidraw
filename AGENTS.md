# Guidelines

- For new DOM/browser API usage, use `app.ownerDocument` and `app.ownerWindow` instead of globals; without `app`, derive them from the mounted node's `ownerDocument` and its `defaultView`.
- When overriding properties of an existing type, prefer `Merge<Base, Overrides>` from `@excalidraw/common/utility-types` over `Omit<Base, keyof Overrides> & Overrides`.

# Crowdin (translations)

Crowdin is the source of truth for `packages/excalidraw/locales/*.json` (except `en.json`). The GitHub integration reads `en.json` from `master` (Crowdin branch `master`, hence `-b master` on every CLI command) and pushes translations to `l10n_master`; edits committed straight to locale files are overwritten on its next sync.

Workflow for changing translations:

1. Check out `l10n_master` and pull. Older locale files would be imported as extra translations and can override translators' newer fixes.
2. Edit the locale JSON files; keep `{{placeholders}}` and tags intact.
3. Upload each edited language: `crowdin upload translations -b master -l <lang> --import-eq-suggestions --preserve-hierarchy`.
   - `--preserve-hierarchy` is required: without it the CLI looks for `en.json` at the root of the Crowdin branch and fails ("Source file … does not exist"), even though `--dryrun` passes.
   - `-l` takes one language (repeated flags keep only the last); without it, every language is uploaded.
   - `--import-eq-suggestions` keeps translations identical to the English source (key names like `Ctrl`, `Tab`, product names); otherwise Crowdin skips them as untranslated.
   - Uploads land as unapproved suggestions. A string with an approved translation keeps exporting the approved one, so changing an approved translation also needs an approval (Crowdin editor, or the API: add the translation, then `POST /approvals`).
4. Sync back: `crowdin download -b master` in the same checkout. The output matches the integration's files byte for byte, so its next sync finds nothing to push.
5. Check `git diff`: the edited files should match your edits exactly (a mismatch means Crowdin still exports another translation). Commit and push to `l10n_master`; CI recomputes `percentages.json`.

---

仓库背景、架构、同步语义、测试矩阵与迭代流程见 [`DEVELOPMENT.md`](./DEVELOPMENT.md)；本节只放硬约束。

## sync-server（本仓库额外添加的账号同步后端）

`sync-server/` 是零依赖（仅用 Node 内置 `node:sqlite`）的同步服务端，与上游 Excalidraw 解耦：删掉它不影响 `packages/*` 与 `excalidraw-app/`。

- 启动：`node sync-server/src/server.mjs`（Node ≥ 22.5）；环境变量与协议表见 `sync-server/README.md`。
- 管理台：`sync-server/admin/` 是独立的 Vue 3 + Element Plus + ECharts 工程，**必须单独构建** `npm --prefix sync-server/admin run build`，产物 `sync-server/admin/dist` 由服务端同源托管在 `/admin`；没有 dist 时自动退回单文件页 `sync-server/src/admin.html`。
- 测试：`sync-server/test/` 下的 `api` / `convergence` / `config` / `params` / `admin` / `admin-console` / `admin-rbac` / `admin-assets` 各自起临时数据目录（`params` 只读文件），用 `node --test` 或直接 `node <file>` 跑，可并行（`admin-assets` 依赖 `admin/dist`，没有产物时自动 skip）。
- 前端单测：`npm --prefix sync-server/admin test`（vitest + jsdom）。管理台文案在 `sync-server/admin/src/i18n.js`，新增 UI 文本请同时补 `zh-CN` 与 `en` 两份，不要在组件里硬编码中文。
- **合并规则双份**：`sync-server/src/merge.mjs` 的 `compareVersions` 必须与 `packages/excalidraw/data/reconcile.ts` 保持语义一致（version 大者胜；相同时 versionNonce **小**者胜）。改一处必须同步改另一处，否则两端收敛会分叉。
- 镜像：`sync-server/Dockerfile` 是**一体镜像**（三阶段：web 构建 → admin 构建 → 零依赖运行时），一个容器同时提供 `/`（前端静态，靠 `SYNC_WEB_DIR`）、`/api/*`、`/admin`；镜像里没有 nginx，TLS 与路由由外部反代一条 `proxy_pass` 搞定。**构建上下文必须是仓库根**（`docker build -f sync-server/Dockerfile .`；compose 里已配 `context: ..`）。`SYNC_WEB_DIR=` 置空即退回纯后端。
- **参数四处同步**：新增/改名任何 `SYNC_*` 必须同时改 ①`src/config.mjs`（或 `admin.mjs` 里的 `process.env` 读法）②`docker-compose.yml` 的 `environment`（compose 不自动透传 shell 变量，漏一行容器里就看不到）③`.env.example` ④`DEPLOY.md` §4 的参数总表。`sync-server/test/params.test.mjs` 会机械校验这四处是否一致（含"compose 里没有服务端不认识的键"和"默认值是否一致"），改完必须先跑它。
- 部署文档：运维向的完整手册是 `sync-server/DEPLOY.md`（37 个参数总表、nginx TLS 反代、备份/恢复、升级回滚、排障速查）；`sync-server/README.md` 只讲镜像与协议。

## 已移除的上游商业入口（保持现状，不要"修回来"）

本 fork 面向自建同步，已删掉全部 Excalidraw+（plus.excalidraw.com / app.excalidraw.com）入口：

- 删除的组件/路由：`excalidraw-app/components/ExportToExcalidrawPlus.tsx`、`ExcalidrawPlusPromoBanner.tsx`、`EncryptedIcon.tsx`、`excalidraw-app/ExcalidrawPlusIframeExport.tsx`，以及 `/excalidraw-plus-export` 路由、命令面板里的 `Excalidraw+` / `Sign up` 条目、`OverwriteConfirmDialog` 的 plus 动作、侧边栏两条 promo 页签内容、TTD 聊天限流气泡里的升级按钮。
- `excalidraw-app/index.html` 里上游那段「Excalidraw+ 用户自动跳转」脚本（`document.cookie.includes("excplus-autoredirect=true")` → `window.location.href = "https://app.excalidraw.com"`）也已删除；它只在 PROD 分支里生效，构建产物里能搜到，属于真会劫持访问的入口，别从上游合并回来。
- 环境变量 `VITE_APP_PLUS_LP` / `VITE_APP_PLUS_APP` / `VITE_APP_PLUS_EXPORT_PUBLIC_KEY` 已从 `.env.*` 与 `vite-env.d.ts` 移除，不要再引入。
- 上游 `packages/excalidraw/locales/*.json` 里仍有 `overwriteConfirm.action.excalidrawPlus.*` 等键，只是文案残留，不会渲染 —— 保留以免触发 Crowdin 同步冲突。
- 同步 UI 文案（角标/欢迎屏/侧栏空态/画板弹窗）在 `excalidraw-app/data/sync/strings.ts`，只做了 zh/en 两套，**不进 `packages/excalidraw/locales`**；新增文案要在这里加（`SYNC_STRING_KEYS` 必须与两份字典同步），改完同步 `en` 与 `zh`。
- 同步 UI 的入口是 `excalidraw-app/components/SyncBadge.tsx`：桌面在 `<Region area="top-right">` 里显示「画板名 + 状态短语」，空间不足（`collapsed`）或移动端（`editorInterface.formFactor === "phone"`）用 `compact` 只显示状态圆点（`aria-label` 带名字），点击都打开 `DocsDialog`。`excalidraw-app/tests/strings.test.ts` 与 `SyncBadge.test.tsx` 覆盖文案字典与角标各状态。
- 防回退：`excalidraw-app/tests/no-plus-surfaces.test.ts` 静态扫描 `excalidraw-app/` 与 `packages/` 下的 `.ts/.tsx/.scss/.css/.html`（跳过 `node_modules`/`dist`/`locales`），出现 `Excalidraw+`、`plus.excalidraw.com`、`VITE_APP_PLUS_*`、plus 组件名、`excplus-auth` 或 `excplus-autoredirect` 即失败（`application/vnd.excalidraw+json` 这个 MIME 已放行）。合并上游后先跑它。
