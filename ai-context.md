# AI Context — Excalidraw 账号同步二开项目

> 用于跨会话保留项目现状、已完成改动、硬约束与产品/UI 待办清单，防止上下文超长后遗漏需求。
> 最后更新：2026-12-29（基于提交 `c6fd4932`）

---

## 1. 项目与当前分支状态

- **仓库路径**：`/Volumes/Data/Gitea/excalidraw`
- **当前分支**：`feat/account-sync` @ `c6fd4932`（已完成上游 `master@65d0ecd9` 合并，**未执行 `git push`**）
- **核心远程**：`origin` (`git@github.com:x2358473/excalidraw.git`)；未配置官方 `upstream`
- **架构速览**：
  - `sync-server/`：零依赖 Node 后端（内置 `node:sqlite`），支持多用户会话（scrypt + HttpOnly cookie）、邀请码注册（`invites.mjs`）、LWW + `versionNonce` 增量同步合并（`merge.mjs`）、AES-256-GCM 静态加密（`seal.mjs`）、图片/缩略图/历史版本快照与 37 项 `SYNC_*` 参数校验。
  - `sync-server/admin/`：独立管理台工程（Vue 3 + Element Plus + ECharts），带 RBAC、审计日志、邀请码管理、系统设置热更新、一键备份与中英双语，由服务端同源托管在 `/admin`。
  - `excalidraw-app/data/sync/`、`components/DocsDialog.tsx`、`components/SyncBadge.tsx`：客户端同步层，多画板 `excalidraw:<docId>` 命名空间隔离、自动防抖推送/离线重试、独立中英文案。
  - `sync-server/Dockerfile`：三阶段一体镜像（web 构建 → admin 构建 → 零依赖运行时），单进程同时提供 `/`、`/api/*`、`/admin`，无容器内 nginx。
- **详细文档入口**：架构与迭代流程见 `DEVELOPMENT.md`，仓库硬约束见 `AGENTS.md`，协议与部署细节见 `sync-server/README.md` / `sync-server/DEPLOY.md`。

### 本地环境与硬约束

1. **包管理器与 Node**：本机 Node 为 `v22.22.1`。`/Users/luobo/.local/bin/pnpm` 是未安装的占位脚本，仓库已迁至 `pnpm@11.28.12`，执行命令须通过 `corepack pnpm`（或指向 `corepack pnpm` 的临时 `PATH` shim）。
2. **合并语义双份同步**：`sync-server/src/merge.mjs` 的 `compareVersions()` 必须与 `packages/excalidraw/data/reconcile.ts` 保持一致（`version` 大者胜；相同时 `versionNonce` 小者胜）。改一处必改另一处。
3. **双套独立文案体系**：画板端同步文案走 `excalidraw-app/data/sync/strings.ts`（`SYNC_STRING_KEYS` + zh/en），管理台走 `sync-server/admin/src/i18n.js`（zh-CN/en）。**不要**写进 Crowdin 管理的 `packages/excalidraw/locales/`。
4. **禁止恢复 Excalidraw+ 入口**：合并上游后必须保留删除状态，通过 `excalidraw-app/tests/no-plus-surfaces.test.ts` 做静态防回退校验（注意该测试不扫描 `public/`）。
5. **参数四处同步**：新增/修改 `SYNC_*` 参数须同步 `sync-server/src/config.mjs`（或 `admin.mjs`）、`sync-server/docker-compose.yml`、`sync-server/.env.example`、`sync-server/DEPLOY.md`，并通过 `node sync-server/test/params.test.mjs`。
6. **Git 约束**：不擅自执行 `git push` 或修改远端。

---

## 2. 上游追平（`c6fd4932`）已完成记录与验证现状

已将 `master`（`65d0ecd9`，领先原分叉基点 `82d5847e` 共 66 个提交）合并进 `feat/account-sync`。

### 5 个显式冲突解决
- `.dockerignore`：采用上游 `!pnpm-lock.yaml` / `!pnpm-workspace.yaml`（移除 `!yarn.lock`），保留 `!sync-server/` 及排除项。
- `AGENTS.md`：同时保留上游 Crowdin 章节与二开硬约束，将 `SyncBadge.tsx` 说明更新为 `<Region area="top-right">`。
- `excalidraw-app/App.tsx`：保留上游 `Region`、`fontProviders`、拆分后的 `DEFAULT_CATEGORIES` 导入及 tab 同步保留 `editingTextElement`；丢弃重新带入的 `APP_ROUTES`、`ExcalidrawPlusIframeExport`、`ExcalidrawPlusPromoBanner`、`isCloudExportWindow`；将 `renderTopRightUI` 迁入 `<Region area="top-right">`（`SyncBadge` 设 `collapse="render" priority={5}`，在 `collapsed || editorInterface.formFactor === "phone"` 时切 `compact`）。
- `excalidraw-app/components/AI.tsx`：保留上游 `#12191` 的 `DiagramToCodeError` + `renderDiagramToCodeError` 安全加固，删除其中的 `VITE_APP_PLUS_LP` / `Excalidraw+` 引导链接。
- `excalidraw-app/vite.config.mts`：保留上游 `scss.api: "modern-compiler"`、`conditions: ["excalidraw-source"]`、Google Fonts Workbox 缓存及移除 `share_target`；去除 `APP_ROUTES`、`exclude: ["/404"]`、`"404.html"`；保留二开的 `server.watch.ignored`、`server.proxy["/api"]`、`navigateFallbackAllowlist: [/^\/(\?|$)/]` 与 `^(?!.*/admin/).*/assets/[^/]+\.js$`。

### 隐藏问题修复
- `vitest.config.mts`：合并自动合并产生的重复 `exclude` 键为 `[...configDefaults.exclude, "worktree-*/**", "sync-server/**"]`。
- 清理上游带入的 Excalidraw+ 入口：删除 `excalidraw-app/app_routes.ts`、`excalidraw-app/tests/appRoutes.test.ts`、`public/404.html`；移除 `vercel.json` 的 `/excalidraw-plus-export` rewrite；去掉 `excalidraw-app/data/googleFonts.tsx` 顶部 JSDoc 中提及 `Excalidraw+` 的注释。
- `sync-server/Dockerfile` & `DEVELOPMENT.md`：第 1 阶段由 `yarn` 迁至 `pnpm@11.28.12`（`pnpm-lock.yaml` / `pnpm-workspace.yaml` / BuildKit cache mount），同步更新文档中的 `yarn` → `pnpm`。
- `sync-server/test/params.test.mjs`：因 pnpm 严格 `node_modules` 不再 hoist `yaml`，改为零依赖解析 `docker-compose.yml` 的 `services.sync.environment` 键名。
- 自动合并复核：`packages/common/src/utils.ts` 的 `isWritableElement`（`email`/`url`/`tel` 修复）及单测完整保留；`HelpDialog.tsx` 无 plus 残留且保留 `Alt+W`。

### 验证现状
- **已通过**：
  - `corepack pnpm install --frozen-lockfile`（15.4s）
  - `corepack pnpm test:typecheck`（`tsc` 0 错误）
  - `eslint --max-warnings=0 excalidraw-app packages/excalidraw packages/common`（0 警告 0 错误）
  - `prettier --check "excalidraw-app/**/*.{ts,tsx,scss}" vitest.config.mts`
  - `vitest run excalidraw-app packages/common`（清理 `googleFonts.tsx` 注释后 `no-plus-surfaces.test.ts` 4/4 通过，其余 237 项首轮全过）
  - `sync-server/test/`：`params`、`config`、`admin`、`api`、`convergence`、`invites` 全过
  - `build:packages && build:app`（已确认 `excalidraw-app/build/sw.js` 含 `allowlist:[/^\/(\?|$)/]` 与 `/^(?!.*\/admin\/).*\/assets\/[^/]+\.js$/`，`build/index.html` 无 plus 残留）
  - `sync-server/admin` 依赖安装、单测（7 文件 51 项）与构建（`npm --prefix sync-server/admin ci && npm --prefix sync-server/admin test && npm --prefix sync-server/admin run build`）
  - `sync-server/test/` 全部 9 套（含 `admin-assets`、`admin-console`、`admin-rbac`）100% 通过
- **待补验证**：
  - [x] `sync-server/admin` 依赖安装、单测与构建
  - [x] 构建 `admin/dist` 后复跑 `admin-assets`、`admin-console`、`admin-rbac`（全过）
  - [ ] 浏览器实测桌面端与移动端 `<Region area="top-right">` 中 `SyncBadge`（含窄屏 `compact` 折叠）及 Google Fonts 渲染
  - [ ] 构建并冒烟验证 Docker 一体镜像（`docker build -f sync-server/Dockerfile -t excalidraw:local .`）

---

## 3. 产品与 UI/UX 审查及待办需求清单

> 从独立、客观的产品与 UI 设计视角梳理。当前底层架构扎实，但前端体验仍停留在 MVP 阶段，存在旅程断层、状态语义误导及“后端已做、前端未露”的能力浪费。

### P0（已完成）

- [x] **邀请码注册链路闭环**：当 URL 含 `?invite=` 且未登录时，自动弹出 `DocsDialog` 并直接切到 `register` 模式（预填邀请码）；注册成功后用 `history.replaceState` 清理 URL 中的 `invite` 参数（`excalidraw-app/components/DocsDialog.tsx`、`app_constants.ts`）。
- [x] **修复 `SyncBadge` 本地模式“假绿灯”**：未登录/无 `?doc=` 时增加 `SyncBadge--local` 修饰类，渲染空心灰点以区分「仅本地」与「已同步」（`excalidraw-app/components/SyncBadge.tsx`、`DocsDialog.scss`）。
- [x] **画板重命名实时联动顶栏与页面标题**：在 `DocsDialog.tsx` 重命名当前画板后调用 `useDocSync` 已导出的 `setDocName` 更新 `SyncBadge`，并同步更新 `document.title` 为 `${docName} — Excalidraw`（`DocsDialog.tsx`、`App.tsx`）。
- [x] **修复多处文案与图标不一致**：
  - `excalidraw-app/components/AppMainMenu.tsx`：移除硬编码中文“我的画板（同步）”，改用 `syncString(langCode, "boards")` 并补齐 `gridIcon`。
  - `excalidraw-app/data/sync/strings.ts`：去掉面向终端用户的 `VITE_APP_SYNC_URL` 报错文案，新增 `errDocNotFound` 并移除废弃侧栏空态键。
  - `excalidraw-app/data/sync/useDocSync.ts`：将 404/同步失败的硬编码中文错误文案改为双语 `syncString()`。
- [x] **清理 `AppSidebar.tsx` 僵尸空壳 Tab**：移除 `AppSidebar.tsx` / `AppSidebar.scss` 及 `App.tsx` 引用，由 `<Excalidraw>` 默认侧栏提供资源库与画布搜索。
- [x] **管理台防误操与 URL 同步**：
  - `sync-server/admin/src/views/Users.vue`：为角色变更（升权/降权）和踢下线增加 `ElMessageBox.confirm` 二次确认（同步补齐 `i18n.js` 中英键）。
  - `sync-server/admin/src/App.vue`：将当前 `tab` 状态同步到 `window.location.hash`（如 `#users`、`#invites`），支持刷新保留与浏览器后退。

### P1（已完成）

- [x] **本地画布一键迁移至云端**：处于本地模式（无 `?doc=`）且画布非空时，在 `DocsDialog` 工具栏提供「保存当前画布到云端」，创建新 doc 后直接推送元素、图片与缩略图并跳转至 `?doc=<id>`（`excalidraw-app/components/DocsDialog.tsx`、`App.tsx`）。
- [x] **上线版本历史与回滚 UI**：复用已有服务端接口（`GET /api/docs/:id/revs`、`POST /api/docs/:id/restore/:rev`）与前端封装（`SyncClient.revisions()` / `restore()`），新增 `HistoryView` 与内联恢复确认；同时加固服务端 `restore`，确保恢复版本高于当前版本并将快照后新增元素打墓碑（`sync-server/src/server.mjs`、`test/api.test.mjs`）。
- [x] **淘汰原生 `window.prompt` / `window.confirm`**：`DocsDialog.tsx` 重命名改为卡片内联输入框（Enter 保存 / Esc 取消），删除与恢复版本改为内联二次确认；当前打开的画板展示「当前」角标且点击关闭弹窗不重载。
- [x] **多端主动拉取与冲突/404 显式反馈**：
  - `SyncClient.pull(since)` 支持增量拉取；`useDocSync.ts` 监听 `window.focus` / `visibilitychange`（5s 节流）自动增量拉取，工具栏新增「立即同步」按钮。
  - 元素冲突覆盖（`result.overwritten > 0`）与打开无权限/不存在的 `?doc=`（404）均通过 `excalidrawAPI.setToast()` 显式提示。

### P2（已完成）

- [x] **用户自助修改密码**：服务端新增 `POST /api/auth/password` 与 `POST /api/auth/logout-all`（`auth.mjs` 的 `destroyOtherSessions` 吊销其他设备会话并写审计日志），前端新增 `changePassword` / `logoutAll` 与 `PasswordView` 修改密码子视图，打通管理员重置临时密码后的闭环。
- [x] **`DocsDialog` 视觉与交互改版**：
  - 未登录时改为 `size="small"` 窄居中布局并补副标题说明。
  - 登录后顶部 `.DocsDialog__accountBar` 显式展示当前登录邮箱、修改密码、退出所有设备与退出入口。
  - 卡片底部的操作收进右下角 `⋯` 菜单（重命名/复制画板/历史/删除，点击外部或 Esc 关闭），新增按最近修改/名称排序、复制画板（含元素与图片）、空缩略图 SVG 占位。
- [x] **管理台体验打磨**：
  - 主题色由 `#2f6feb` 统一至画板端主色 `#6965db`（含 `--el-color-primary*` 色阶）。
  - 补充品牌标识、侧栏 6 项导航图标及窄屏（≤900px）抽屉折叠适配（收拢 `Users.vue` 操作列 `min-width="280"` 并允许换行）。
  - 移除顶栏与左侧菜单重复的「系统设置」按钮，改为「打开画板」外链（`session.appUrl`）。
  - `sync-server/admin/src/views/Docs.vue` & `src/admin.mjs`：新增 `GET /api/admin/docs/:id/thumb`（CSP `sandbox`）与只读缩略图预览弹窗，直跳「打开」仅对当前管理员本人拥有的画板启用。

---

## 4. 会话恢复建议

新会话继续开发时，先读本文件与 `AGENTS.md` / `DEVELOPMENT.md`：
1. 用 `git status` 与 `git log --oneline -n 5` 确认仍处于预期分支与提交。
2. 根据用户指定的优先级（默认从 **P0** 开始）逐项实现，每完成一批同步勾选本文件中的 `- [x]`。
3. 改动后按 `DEVELOPMENT.md` 门禁验证（记得用 `corepack pnpm`）：`tsc`、`eslint --max-warnings=0`、`prettier`、受影响的 `vitest` / `sync-server/test` / `admin` 测试。
