# 开发与迭代手册（本 fork）

> 这是本仓库**唯一**的"我改了什么 / 为什么这么改 / 下一步怎么做"入口。硬约束清单在 [`AGENTS.md`](./AGENTS.md)，协议与部署细节在 [`sync-server/README.md`](./sync-server/README.md)；本文负责讲清上下文、架构、同步语义、验证方式与迭代流程。

---

## 1. 这个仓库和上游 Excalidraw 的关系

上游 `excalidraw/excalidraw` 提供两样东西：**`packages/excalidraw`（发布到 npm 的 React 组件库）** 与 **`excalidraw-app`（excalidraw.com 的应用外壳）**。上游的开源版是**无账号、无服务端存储**的：画布只存在当前浏览器的 `localStorage` / `IndexedDB`，分享链接靠"压缩 + 一次 POST 换 id"。

本 fork 在**不改动上游核心绘图语义**的前提下，补了三块，并砍掉了上游的商业入口：

| 区块 | 位置 | 作用 |
| --- | --- | --- |
| 账号同步服务端 | `sync-server/` | 零依赖 Node HTTP + `node:sqlite`，多用户、多画板、增量同步、图片/缩略图/历史版本 |
| 现代化管理台 | `sync-server/admin/` | 独立 Vue 3 + Element Plus + ECharts 工程，构建产物由服务端同源托管在 `/admin` |
| 客户端同步层 | `excalidraw-app/data/sync/`、`components/DocsDialog.tsx`、`components/SyncBadge.tsx`、`app_constants.ts`、`data/tabSync.ts`、`data/LocalData.ts`、`data/localStorage.ts` | 登录/注册、多画板、自动推送与拉取、离线重试、同步状态角标 |
| 商业入口移除 | 见 `AGENTS.md` | 删除全部 Excalidraw+（plus/app.excalidraw.com）入口与 `VITE_APP_PLUS_*` |

**红线**：`packages/*` 是上游发布物，除非必须，不改它的公共 API 语义；必须改时在 PR/提交说明里写清"为什么不能只改 app 侧"。

---

## 2. 架构与数据流

```
浏览器 (excalidraw-app)
  │  ① 场景变更 onChange → SyncClient.push()
  │  ② 打开画板 → SyncClient.pull()  → reconcileElements() 合并
  ▼
/api/docs/:id/sync   (POST { baseRev, elements[], appState })
  │
  ├─ merge.mjs 逐元素比较 version/versionNonce → 只写"应胜"的行
  ├─ elements 表 (PK doc_id+element_id, last_rev 标记本次被写入)
  └─ docs 表 (rev 单调递增；appState 白名单)

图片：/api/docs/:id/files  → data/files/<docId>/<fileId>（静态加密后落盘）
缩略图：/api/docs/:id/thumb → data/thumbs/<docId>
历史：每 rev % 5 == 1 快照进 doc_revs（gzip），按 SYNC_MAX_REVS 裁剪
```

### 关键设计决策（改之前先读）

| 决策 | 为什么 |
| --- | --- |
| 合并用 **LWW + versionNonce** 而不是 OT/CRDT | 与上游 `reconcileElements` 语义完全一致，客户端不需要改合并逻辑；代价是"最后写入者胜"，不做字段级合并 |
| 服务端也做合并（而不是盲存 payload） | 多设备并发时服务端必须有权威判定，否则两端各自"赢"，越拉越乱 |
| `last_rev` 增量拉取 | 拉取只回传 `last_rev > since` 的行；**输的一方也能拿到赢家**（服务端胜时也会把该行 `last_rev` 推进） |
| 元素整体覆盖，不做字段级 diff | 实现简单、行为可预测；元素体积小，带宽可接受 |
| 静态加密（AES-256-GCM）而非 E2EE | 明确取舍：**服务端管理员可读是允许的**，目标是"外部/其他用户拿不到"；E2EE 会让服务端合并、缩略图、管理台全部失效 |
| `node:sqlite` 而不是 Postgres | 零依赖、单文件、备份就是复制一个 `.db`；单机部署足够 |
| 客户端 localStorage 用 `excalidraw:<docId>` 命名空间 | 一个浏览器可同时持有多个画板，互不覆盖；无 `?doc=` 时是"本地模式" |
| 注册**只能靠邀请码**，管理员不代建账号 | 私有部署不需要自助注册；邀请码可限次/限期/吊销，比"管理员建号再发密码"更安全（密码从不过第三只手），`SYNC_ALLOW_REGISTRATION` 退化为总闸 |

---

## 3. 同步语义（最容易改坏的地方，务必成对修改）

1. **版本比较**：`version` 大者胜；`version` 相同时 `versionNonce` **小**者胜。
   - 双实现：`sync-server/src/merge.mjs` 的 `compareVersions()` 与 `packages/excalidraw/data/reconcile.ts`。
   - **改一处必须改另一处**，否则客户端与服务端收敛结果分叉（`test/convergence.test.mjs` 会抓）。
2. **墓碑**：删除不物理删，带 `isDeleted`。
   - 服务端保留 `SYNC_DELETED_ELEMENT_TTL_DAYS`（默认 7 天）。
   - 客户端推送时带 `updated > now - DELETED_ELEMENT_TIMEOUT`（1 天）的墓碑，其余不带。
3. **appState 只同步白名单**：`viewBackgroundColor`、`gridSize`。新增键要同时改 `sync-server/src/config.mjs` 的 `appStateKeys` 与客户端 `SyncClient.pickAppState()`。
4. **推送只发变化的元素**：`synced: Map<id, "version:nonce">` 记录已确认状态；服务端回传的元素会记为已同步，避免回环重推。
5. **失败自动重试**：网络/5xx 时角标进入 error 态，下一轮写操作自动重试；重启服务端后无需刷新页面。
6. **撤销/重做要产生新版本**：`packages/excalidraw/history.ts` 的 `excludedProperties` 排除了 `version`/`versionNonce`，保证 undo 也算新动作，否则协作下会被对端判负。

---

## 4. 目录地图

```
sync-server/                    零依赖服务端（Node ≥ 22.5）
  src/config.mjs                所有环境变量与默认值
  src/db.mjs                    schema + PRAGMA + 事务 + 备份(VACUUM INTO)
  src/auth.mjs                  scrypt 口令、会话 token(sha256 入库)、cookie、限流
  src/seal.mjs                  AES-256-GCM 静态加密（[0xa7][iv][tag][ct]）
  src/merge.mjs                 与 reconcile.ts 对齐的版本比较
  src/store.mjs                 图片/缩略图落盘 + 路径净化
  src/server.mjs                HTTP 路由（/api/**）
  src/admin.mjs                 管理台 API + SPA 静态托管 + RBAC + 审计
  src/admin.html                没有 admin/dist 时回退用的单文件页
  admin/                        独立前端工程（Vue3 + Element Plus + ECharts）
    src/{api.js,i18n.js,format.js,App.vue,styles.css}、src/views/*.vue
    test/*.test.js              vitest + jsdom 前端单测
  test/*.test.mjs               后端 6 套集成测试
  Dockerfile                    一体镜像（三阶段：web 构建 → admin 构建 → 零依赖运行时，无反代）
  docker-compose.yml            全参数化部署（environment 里逐条列了 20 个变量；context 是仓库根）
  .env.example                  所有 SYNC_* 的注释模板（cp 成 .env）
  README.md

excalidraw-app/
  data/sync/{api,auth,SyncClient,SyncFileManager,useDocSync,strings}.ts
  components/{DocsDialog.tsx,DocsDialog.scss,SyncBadge.tsx}
  tests/{strings,SyncBadge,no-plus-surfaces}.test.*
  app_constants.ts              SYNC_DOC_PARAM / storageKey() / readDocIdFromLocation()
  data/tabSync.ts               多标签页版本号（按 storageKey 分桶）
```

---

## 5. 本地开发

### 依赖与端口

| 组件 | 端口 | 说明 |
| --- | --- | --- |
| `excalidraw-app` dev server | 3001 | **必须用 `http://localhost:3001`**，vite 只绑 `localhost`/`::1`，`127.0.0.1` 会失败 |
| `sync-server` | 3002 | 同时是 `/api/**` 与 `/admin` |
| 管理台 dev server | 5180 | `npm --prefix sync-server/admin run dev`，`/api` 代理到 3002 |
| 后端测试 | 3198/3199 | 测试各自起临时数据目录 |

### 首次准备与启动

```powershell
cd E:\gitea\excalidraw
yarn install --frozen-lockfile          # 约 5 分钟
yarn build:packages                     # common → element → excalidraw，约 90s
node sync-server/src/server.mjs         # 另开窗口：3002
cd excalidraw-app; node ..\node_modules\vite\bin\vite.js --port 3001 --strictPort
```

管理台（改了 `sync-server/admin/**` 才需要）：

```powershell
npm --prefix sync-server/admin install           # 首次
npm --prefix sync-server/admin run build         # 产物 -> sync-server/admin/dist
npm --prefix sync-server/admin test              # 前端单测
```

### 服务端环境变量（详见 `sync-server/README.md`）

`SYNC_PORT`(3002) `SYNC_HOST`(127.0.0.1) `SYNC_DATA_DIR` `SYNC_MASTER_KEY`(设了就静态加密) `SYNC_SESSION_TTL_DAYS`(30) `SYNC_COOKIE_SECURE` `SYNC_MAX_BODY_MB`(16) `SYNC_CORS_ORIGIN` `SYNC_ALLOW_REGISTRATION` `SYNC_ADMIN_TOKEN`(应急令牌) `SYNC_ADMIN_EMAIL`/`SYNC_ADMIN_PASSWORD`(引导管理员) `SYNC_PUBLIC_APP_URL`(管理台"打开画板"用) `SYNC_SQLITE_SYNCHRONOUS`(FULL) `SYNC_MAX_REVS`(10) `SYNC_DELETED_ELEMENT_TTL_DAYS`(7) `SYNC_LOG_REQUESTS`

### 前端同步变量

- `VITE_APP_SYNC_URL`：空 = 同源（dev 下由 vite `server.proxy["/api"]` 转发到 `VITE_APP_SYNC_PROXY`，默认 `http://127.0.0.1:3002`，这样没有 CORS、cookie 是一方 cookie）。
- 生产环境要同源部署（nginx 把 `/api` 反代到 sync-server），否则要在服务端设 `SYNC_CORS_ORIGIN` 并开 `SYNC_COOKIE_SECURE`。

### Windows 沙箱常见坑（本机验证过）

```powershell
$env:TEMP = $env:TMP = "E:\gitea\.tmp-esbuild"     # 否则 vite/esbuild 清理临时文件 Access denied
npm --cache E:\gitea\.tmp-npm-cache ...            # 默认 npm 缓存在沙箱里不可写
npm install --ignore-scripts                       # 绕开 postinstall 的 spawn EPERM
```

- `vite build` 报 `Error: spawn EPERM`（esbuild 子进程）→ 需要放开沙箱（`danger-full-access`）。
- prettier 入口是 `node node_modules\prettier\bin-prettier.js`（`bin/prettier.cjs` 不存在）。
- `node sync-server/test/config.test.mjs` 在沙箱里必失败：它用 `spawnSync(..., { encoding: "utf8" })` 抓子进程输出，管道 stdio 被禁 → `status: null, error: EPERM`，报 `Error: child failed: undefined`（`test/config.test.mjs:34`）。放开沙箱后才是真结果，别当回归。
- PowerShell 里 node 的 `UNDICI-EHPA`/`ExperimentalWarning` 打到 stderr 会让命令显示 `[exit code: 1]`，**不代表失败**，要看实际输出。

---

## 6. 测试与门禁

| 命令 | 覆盖 | 现状 |
| --- | --- | --- |
| `node node_modules\typescript\bin\tsc` | 全项目类型检查（= `yarn test:typecheck`） | 0 错误 |
| `node node_modules\eslint\bin\eslint.js --max-warnings=0 excalidraw-app packages/excalidraw` | lint（仓库门禁要求 0 warning） | 0 |
| `node node_modules\prettier\bin-prettier.js --check "excalidraw-app/**/*.{ts,tsx,scss}"` | 格式 | clean |
| `node node_modules\vitest\vitest.mjs run excalidraw-app` | 前端 app 侧（文案字典、角标、plus 防回退） | 全绿 |
| `node sync-server/test/api.test.mjs` 等 8 个 | 后端接口 / 收敛 / 管理台三种鉴权 / SPA 托管 / 参数四处同步 / **邀请码**（`invites.test.mjs`） | 全绿（`config.test.mjs` 见上节沙箱坑） |
| `npm --prefix sync-server/admin test` | 管理台 48 项（i18n/format/api/登录/用户页/邀请码页） | 全绿 |
| `yarn build:app` | 生产构建（含 `tsc` 之外的类型剥离） | 通过 |

**已知的既有失败（不是我们引入的）**：全量 `vitest run` 里 `packages/excalidraw/components/DefaultSidebar.test.tsx`(7) 与 `Sidebar/Sidebar.test.tsx`(3) 失败，原因是 `packages/excalidraw/components/hoc/withInternalFallback.tsx:18` 的 `useTunnels()` 返回 `undefined`（该 commit 自带）；`packages/element/tests/fractionalIndex.test.ts` 在并行负载下偶发超时，单跑通过。

### 提交前清单

1. `tsc` 0 错误；2. `eslint --max-warnings=0` 0 warning；3. prettier clean；
2. 动过服务端 → 跑后端 8 套；动过管理台 → `npm --prefix sync-server/admin test` + `run build`；
3. 动过 `excalidraw-app` → `vitest run excalidraw-app`；
4. 动过同步语义 → 必须跑 `test/convergence.test.mjs`，并确认 `merge.mjs` 与 `reconcile.ts` 仍一致；
5. 改了 UI 文案 → 中英两份都补。

---

## 7. 规则与规范（硬性）

### 代码

- **最小改动**：只改目标行，不顺手重构、不顺手格式化无关文件。
- `packages/*` 的公共 API 不随意改；必须改时优先"增量导出"而非改签名。
- 新增浏览器 API 用 `app.ownerDocument` / `app.ownerWindow`（`AGENTS.md` 已有约定）。
- 覆盖已有类型属性用 `Merge<Base, Overrides>`。
- 同步相关的新类型放 `excalidraw-app/data/sync/`，不要把 `@excalidraw/excalidraw` 的内部类型泄露到 app 外。

### 文案（i18n）

- **`excalidraw-app` 侧**：一律走 `excalidraw-app/data/sync/strings.ts`，`SYNC_STRING_KEYS` 与 zh/en 两份字典必须同时补；**不要**写进 `packages/excalidraw/locales/`（那是 Crowdin 管理的，手改会和上游翻译同步冲突）。
- **管理台**：一律走 `sync-server/admin/src/i18n.js`，zh-CN 与 en 两份同时补；组件里不硬编码中文。
- 上游 58 个 locale 里残留的 `overwriteConfirm.action.excalidrawPlus.*` 等键**故意保留**：已无代码引用、永远不渲染，删它只会制造 Crowdin 冲突。

### 安全（服务端）

- 所有 SQL 用参数绑定，禁止拼接。
- 文件路径一律过 `store.mjs` 的 `safe()` 白名单正则；静态资源走 `distFile()` 的 `path.resolve` 前缀校验（已挡住 `..` 穿越）。
- 用户上传/可回显的字节响应（图片）必须带 `Content-Security-Policy: sandbox; default-src 'none'`。
- 错误响应统一 `{ error: { code, message } }`，不要把 SQL/堆栈透出。
- 口令 scrypt（N=16384,r=8,p=1）+ `timingSafeEqual`；会话 token 只存 sha256；cookie `HttpOnly; SameSite=Lax`。
- `SYNC_MASTER_KEY`、`SYNC_ADMIN_TOKEN` 不进日志、不进前端。

### 数据与迁移

- schema 变更写在 `db.mjs`，用 `PRAGMA table_info` 判断后 `ALTER TABLE`，必须对**已有数据目录**幂等可重放。
- 变更前先 `GET /api/admin/backup` 备份（`VACUUM INTO` 出来的单文件）。
- 元素表**没有时间戳列**，统计"编辑数"只能用 `docs.updated_at`；需要更细的统计要新增列并回填，否则会失真。

### 流程

- 不执行 `git push`、不改远端；本地提交前跑完第 6 节清单。
- 从上游合并时：`App.tsx` / `AppMainMenu.tsx` / `AppWelcomeScreen.tsx` / `AppSidebar.tsx` / `AppFooter.tsx` / `TTDDialog/Chat/ChatMessage.tsx` / `HelpDialog.tsx` 会因"上游还在加 plus 入口、我们已删"而冲突 → **一律保留删除侧**，然后跑 `vitest run excalidraw-app/tests/no-plus-surfaces.test.ts` 复核。

---

## 8. 常见任务怎么做（recipe）

**加一个后端接口**

1. `src/server.mjs` 加路由（注意 `handleDocs` 里 `parts` 已剥离前缀，取 `parts[0]` 是 docId 之后的动作名）；
2. 需要鉴权/审计的放 `admin.mjs`，写操作补 `audit(...)`；
3. `sync-server/README.md` 的协议表加一行；
4. `test/api.test.mjs`（或 `admin*.test.mjs`）加断言。

**加一个管理台页面**

1. `admin/src/api.js` 加方法 → 2. `admin/src/views/Xxx.vue` → 3. `admin/src/App.vue` 的 `tab` 与菜单项、`defineAsyncComponent` 保持懒加载 → 4. `admin/src/i18n.js` 补 zh/en → 5. `admin/test/*.test.js` 加用例 → 6. `npm --prefix sync-server/admin test && run build`。

**改同步协议**

1. 客户端 `SyncClient.pull/push` 与 `useDocSync`；
2. 服务端 `/api/docs/:id/sync` 处理；
3. 若涉及版本比较，双实现一起改；
4. 跑 `test/convergence.test.mjs` + `vitest run excalidraw-app`；
5. 用两个浏览器（或清 localStorage）手工验一次"离线改 → 恢复 → 不丢"。

**排查"改完不同步"** 按顺序查：`?doc=` 是否存在 → 登录 session（`/api/auth/me`）→ `VITE_APP_SYNC_URL`/proxy → 网络面板里 `/api/docs/:id/sync` 的状态码 → 服务端 `docs.rev` 是否增长 → `elements.last_rev` 是否被推进 → 角标状态（`SyncBadge--error` 的 title 有具体错误）。

**跟上游同步（把 `excalidraw/excalidraw` 的新提交并进来）**

1. 准备（只需一次）：`git remote add upstream https://github.com/excalidraw/excalidraw.git`；这个远程只用来 `fetch`，**永远不要往它 push**；
2. `git fetch upstream master`；
3. 先**试合并**看冲突，不动工作区也不动任何引用：`git merge-tree --write-tree --name-only HEAD upstream/master`（退出码 1 表示有冲突，随后列出冲突文件；输出里带 `Auto-merging …` 的是自动合并成功，不用管）；
4. 确认没问题再 `git merge upstream/master`。截至 2026-11，固定只有三处冲突，处理约定：
   - `excalidraw-app/App.tsx`：上游改到我们已删的 Excalidraw+/cloud-export 分支时**保留删除侧**，不要把 `APP_ROUTES`、`ExcalidrawPlusIframeExport` 之类带回来；
   - `excalidraw-app/components/ExcalidrawPlusPromoBanner.tsx`：上游常改、我们整份删除，出现 `modify/delete` 冲突时 `git rm` 保留删除侧；
   - `excalidraw-app/vite.config.mts`：两边的写法都落在 `workbox` 块开头，取上游的 `navigateFallbackAllowlist`（含 `APP_ROUTES` 展开），但**必须保留**我们的 `^(?!.*\/admin\/).*\/assets\/[^/]+\.js$` —— 否则管理台的 JS 会被 app 的 `CacheFirst` 缓存 90 天，升级镜像后管理台继续跑旧代码；
5. 上游可能顺带带进 `public/404.html`、`vercel.json`、`app_routes.ts`，其中含 `plus.excalidraw.com`、MCP、CLI 链接：按 §7「上游商业入口已删，不要修回来」剥掉链接或整份不带进来。注意 `excalidraw-app/tests/no-plus-surfaces.test.ts` 的扫描根只有 `excalidraw-app` 与 `packages`，**不覆盖 `public/`**，所以 404 页要么别带进来，要么手工确认里面没有 plus 链接；
6. 解完冲突跑 §6 的完整矩阵（`tsc`、`eslint`、`vitest run excalidraw-app packages/common`、后端 8 套、管理台 vitest），再按需重建镜像；
7. 风险预期：`sync-server/**` 与 `excalidraw-app/data/sync/**` 上游从未改动过，永远不会冲突；冲突只可能出现在上面那几个 `excalidraw-app` 文件；纯编辑器改动（`packages/excalidraw`、`packages/element`）基本零风险，`packages/common/src/utils.ts`（`isWritableElement`）被改得不勤，但真要合并时记得**我们的邮箱修复不能被上游覆盖掉**。

---

## 9. 已知限制与后续路线

- **没有实时协作**：仍是上游 socket.io 那条路，需要 `excalidraw-room`（不在本仓库），当前是"定时/变更触发"的准实时（约 1.2s 防抖 push + 拉取）。
- **整元素覆盖**：同一元素两端同时改不同属性时，整体判胜负，会丢失一边的属性修改（可接受，但要知道）。
- **单机 SQLite**：无水平扩展；多实例需要换 Postgres + 共享文件存储（未做）。
- **无前端 e2e**：`vitest` 只测纯逻辑与组件；UI 靠 ego-browser 手工验证 + 静态防回退测试。
- **缩略图**有 30s 节流（`SYNC_THUMB_TIMEOUT`），频繁改动时列表缩略图不是实时。
- **管理台 bundle** 约 1.0MB JS（Element Plus + ECharts），已按视图拆 chunk、EP 按需引入；如还要压，可把 ECharts 再拆到按需图表类型。
- **邀请码靠人工分发**：没有邮件/IM 发送通道，管理台只负责生成、复制码与复制链接；码不绑定邮箱（谁拿到谁用），需要限定到个人时就设「一次 + 有效期」。

---

## 10. 部署（Docker）

> 运维视角的完整手册在 [`sync-server/DEPLOY.md`](sync-server/DEPLOY.md)（参数总表 37 项、nginx TLS 反代、备份/恢复、升级回滚、排障）。本节是给改代码的人看的。

**一个镜像就是整个产品**：容器同时提供 `/`（前端 SPA）、`/api/*`、`/admin`，不做 TLS，镜像里也没有 nginx。外部反代只需要一条 `proxy_pass`。同源是硬要求（cookie 是 `SameSite=Lax`），一体镜像天然满足——拆成两个源反而会掉登录。

| 镜像 | 文件 | 内容 | 做什么 |
| --- | --- | --- | --- |
| `excalidraw` | `sync-server/Dockerfile`（**构建上下文＝仓库根**） | Node 22 + `src/` + `admin/dist` + `web/` | `/` 静态、`/api/*`、`/admin`；零运行时依赖、非 root |

```bash
# 参数集中在 sync-server/.env（见 .env.example），构建上下文已配成仓库根
cd sync-server && cp .env.example .env    # 填 SYNC_MASTER_KEY
docker compose up -d --build

# 或手动：注意 -f 指到 sync-server/Dockerfile，而上下文是 "."（仓库根）
docker build -f sync-server/Dockerfile -t excalidraw:local .
```

三个阶段：`web`（node:24 + yarn，`build:packages && build:app`）→ `admin`（`npm ci && npm run build`）→ 运行时（只拷产物，零依赖）。

**只想要后端**：`SYNC_WEB_DIR=`（空）→ `/` 不再托管前端，`/api` 与 `/admin` 照旧，前端交给 CDN/别的容器——但必须同源。

反代一条即可：`location / { proxy_pass http://127.0.0.1:3002; }`，`client_max_body_size` 与 `SYNC_MAX_BODY_MB` 对齐，`proxy_read_timeout` 给到 120s（大画板首次同步 + 加解密）。静态缓存由服务端自己给：`/assets/**` 一年 immutable，`index.html`/`sw.js`/`manifest` no-store，其余 1 小时。

参数传递的五个坑（会静默失效，不是报错）：

1. compose **不会**自动透传 shell 变量，`environment:` 里逐条列了变量；新参数要加一行，否则容器里看不到。
2. `SYNC_MASTER_KEY` 用 `${SYNC_MASTER_KEY:?...}` 守卫，缺失直接启动失败，而不是空 key 明文落盘。
3. `VITE_*` 是构建期常量，改前端地址必须**重新构建镜像**；`SYNC_*` 才是运行时。
4. cookie 是 `SameSite=Lax`：前后端必须同源，否则表现为"登录成功但刷新变未登录"。
5. `.env.production` 里的 `VITE_APP_SYNC_URL` 必须保持注释：vite 让 .env 文件优先于 shell 环境，空值会让 `--build-arg` 被静默忽略。

容器停止时走 `SIGTERM` → 停收新连接 → `db.close()` checkpoint WAL（实测 `sync.db-wal` 263KB → 0，`podman stop` 退出码 0）。镜像内置 `HEALTHCHECK`（`/api/health`）。

**实测（本机 podman 5.8.2 + WSL2）**：`podman build -f sync-server/Dockerfile -t excalidraw:local .` 成功（**251 MB**，首次约 9 分钟；只改前端后重建约 3 分钟，yarn 层命中缓存）。容器起来后逐项验过：`/api/health` → `{ok:true,atRest:true,web:true}`、`/` 返回前端壳且引用的 `/assets/*.js` 全部 200（无 `excalidraw+` 残留）、`/admin` 200 + 管理员账号登录 + overview 计数正确、注册 → 建画板 → `/sync` 推元素 → `?since=0` 拉回、无 cookie 401、`/data` 里 `sync.db` + WAL 正常、重启容器后数据仍在。

podman 与 docker 的三处差异（命令见 `sync-server/README.md` §3.1）：

1. buildah **丢弃 `HEALTHCHECK`**（`podman image inspect` 的 `Config.Healthcheck` 是 `null`）→ `docker-compose.yml` 里另写了一份 `healthcheck:`；裸 `podman run` 用 `--health-cmd`。
2. 构建上下文必须**同时**带 `.env.development` 与 `.env.production`：`scripts/buildPackage.js` 两个都解析，缺一个 `yarn build:packages` 直接 `ENOENT … /.env.development`。
3. Windows 下发布端口在 `localhost` 不通（Windows 侧只有 `wslrelay.exe` 监听 `[::1]`，curl 拿到空响应），要用 `podman machine ssh "ip -4 -o addr show eth0 …"` 得到的机器 IP；Linux / 真实反代不受影响。

---

## 11. 变更记录

| 阶段 | 内容 |
| --- | --- |
| P1 | `sync-server/`：SQLite schema、认证、`/api/docs/:id/sync` 增量合并、图片批次上传、缩略图、历史版本与回滚、`api.test.mjs`(40) + `convergence.test.mjs`(15) |
| P2 | `excalidraw-app/data/sync/*`：登录注册、多画板、`excalidraw:<docId>` 本地命名空间、`DocsDialog`、`SyncBadge`、离线重试；`App.tsx` 接线 |
| P3 | 修 3 个真类型错误（`getNonDeletedElements`、`exportScene` 的 `config`、`updateScene` 的 `Pick<AppState,K>`）；`eslint --fix` 22 条；`vitest.config.mts` 排除 `sync-server/**` |
| A | 极简后台：`src/admin.mjs` + `src/admin.html`（单文件、CSP `default-src 'none'`）+ `test/admin.test.mjs`(48) |
| B | 现代化管理台：`admin/`（Vue3+EP+ECharts）、RBAC（账号管理员 / 应急令牌）、`audit_log`、注册开关、备份下载、`admin-console.test.mjs`(50)、`admin-rbac.test.mjs` |
| B2 | 包体优化（视图懒加载、EP 按需引入，登录壳 1063→365KB）、管理台前端单测 40 项、`admin-assets.test.mjs`（SPA 托管/CSP/404 语义）、中英双语（`i18n.js` + 语言切换） |
| C | 删除全部 Excalidraw+ 入口（组件/路由/env/命令面板/欢迎屏/侧栏/TTD 升级气泡/HelpDialog 博客链接），`HelpDialog` 之后仅剩 docs/github/youtube |
| C2 | 同步 UI 全量双语：`data/sync/strings.ts`（44 键）+ `DocsDialog`/`SyncBadge`/欢迎屏/侧栏空态；移动端 `compact` 圆点角标；`tests/strings.test.ts`、`SyncBadge.test.tsx` |
| C3 | `no-plus-surfaces.test.ts`：静态防回退（禁 `Excalidraw+`/`plus.excalidraw.com`/`VITE_APP_PLUS_*`/plus 组件名，放行 `application/vnd.excalidraw+json` 这个 MIME） |
| D | 镜像化：`sync-server/Dockerfile` 改成**一体镜像**（三阶段：web 构建 → admin 构建 → 零依赖运行时；无反代、非 root、`node:sqlite` 构建期自检、HEALTHCHECK、SIGTERM 优雅关闭并 checkpoint WAL）、全参数化 `docker-compose.yml`（构建上下文＝仓库根）+ `.env.example`、`server.mjs` 新增 `SYNC_WEB_DIR` 静态托管（`/` + `/assets` 缓存策略 + SPA 回落 + 缺资源 404）、`SIGTERM` 关闭路径修复；废弃并删除根 `Dockerfile.web` |
| D2 | 用本机 podman 真实构建并跑通一体镜像（251MB）：Dockerfile 补 COPY `.env.development`（`scripts/buildPackage.js` 两个 env 都解析，缺则 `build:packages` ENOENT）；compose 增 `healthcheck:`（buildah 丢镜像 HEALTHCHECK）；真机验证抓到 `excalidraw-app/index.html` 里残留的 `excplus-autoredirect` → `app.excalidraw.com` 跳转脚本（已删），`no-plus-surfaces.test.ts` 的扫描扩展名加 `.html` 防再犯 |
| D3 | 参数全量可配置：`config.mjs` 从 18 个 `SYNC_*` 扩到 **37 个**（全部带默认值），新增 `SYNC_TRUST_PROXY`（反代后取真实 IP，审计/限流不再按反代 IP）、`SYNC_COOKIE_NAME/SAMESITE`、`SYNC_MAX_FILE_MB`、`SYNC_SNAPSHOT_EVERY`、`SYNC_APP_STATE_KEYS`、限流四件套、scrypt 四项、管理台四项；修掉 `SYNC_ALLOW_REGISTRATION` 只认 `"false"` 的坑（现在 `0/no/off` 都能关）；新增 `sync-server/DEPLOY.md`（参数表 + nginx TLS 反代 + 备份/恢复 + 升级 + 排障）、`test/config.test.mjs`（40 项：默认值/覆盖/布尔拼写/cookie 与 IP 提取）与 `test/params.test.mjs`（参数四处同步：src ↔ compose ↔ .env.example ↔ DEPLOY.md） |
| D4 | 在局域网 Ubuntu（Docker 29）上真实构建并验证一体镜像：镜像 364 MB、增量重建 ~1 分钟；容器实测 health `{ok,atRest,web}`、`/` 6297 B 无 plus 残留、`/admin` 200、注册 201 + 同步 rev 1 + 管理台登录都通过、`docker stop` 退出码 0 且 WAL 已 checkpoint。顺带修两处真问题：`sync-server/Dockerfile` 去掉 `# syntax=docker/dockerfile:1.7`（没有 Docker Hub 出口的机器会卡在拉前端镜像）；`db.mjs` 启动前检查 `SYNC_DATA_DIR` 可写，bind-mount 属主不对时直接给出 `chown 1000:1000` 提示而不是裸 SQLite 报错 |
| E | 二开收尾三件：①`packages/common/src/utils.ts` 的 `isWritableElement` 补 `email/url/tel`（原来只有 `text/number/password/search`，邮箱框里按 `@`＝Shift+2 会命中 `actionZoomToFitSelection` 的 `code === Digit2 && shiftKey`，字符被 `preventDefault` 吞掉同时画布执行 zoomToFit；同理 `a/r/l/o/d/t/p/n/e/h/f/q` 会静默切工具）+ `utils.test.ts` 用例；②注册改为**邀请码制**（详见下方 E2）；③左上角菜单删 `MainMenu.DefaultItems.Socials`（GitHub/关注我们/Discord）与命令面板四条社交链接（含 YouTube），图标 import 一并收窄 |
| E2 | 邀请码注册全链路（**未新增任何 `SYNC_*`**）：`src/invites.mjs`（`ABCD-EFGH-JKLM` 12 位、字母表剔 `O0I1`、比对忽略大小写与连字符、原子 `UPDATE … WHERE used < max_uses` 消费、失败不消耗、幂等吊销、`linkFor()` 拼 `SYNC_PUBLIC_APP_URL?invite=`）+ `db.mjs` 新表 `invites` + `admin.mjs` 三条路由（`GET/POST /api/admin/invites`、`DELETE /api/admin/invites/:code`）+ overview 加 `invites` 计数 + `server.mjs` register 校验顺序（总闸→限流→邮箱格式→密码强度→邀请码可用→邮箱未占→同事务消费+建号）+ 管理台「邀请码」页（`views/Invites.vue`，列表/生成/复制码/复制链接/吊销，中英双语）+ 画板页 `AuthForm` 增邀请码字段并支持 `?invite=` 预填（`app_constants.ts` 的 `readInviteFromLocation`）+ `strings.ts` 四键 + `test/invites.test.mjs`（覆盖门禁/生成/兑换/普通用户/失败不消耗/多次/过期/吊销/参数校验/总闸/审计）+ `test/invite-fixture.mjs`（既有 5 个测试文件补 `seedInvite`）+ `admin/test/invites.test.js`。审计动作 `invite.create`/`invite.revoke`/`user.register` |
| E3 | 修一体镜像下的 **PWA 劫持 `/admin`**：`excalidraw-app/vite.config.mts` 的 `VitePWA.workbox` 原来没有 `navigateFallbackDenylist`，workbox 默认把 scope（`/`）内所有导航回落预缓存的 `index.html` → 浏览器先打开过画板后，访问同源的 `/admin` 渲染出的是画板（`curl` 同一 URL 却正常，故只能靠真机发现）；同时 `/assets/[^/]+\\.js$` 那条 `CacheFirst`（`lazy-chunks`，90 天）也会命中 `/admin/assets/*.js`，升级镜像后管理台可能继续跑旧 JS。修法：`navigateFallbackAllowlist: [/^\/(\?|$)/]` —— 只有 `/`（含查询串，`?doc=`/`?invite=` 都落在这条上）走缓存 app shell，其余一律走网络，`/admin`、`/api` 乃至任何未知路径都交给 sync-server 应答（与上游 `#12654` 的 `navigateFallbackAllowlist` 同思路；上游还列了 `APP_ROUTES`，我们目前没有额外路由，故只列 `/`）。同时把 `/assets/[^/]+\.js$` 那条 `CacheFirst` 收成 `^(?!.*\/admin\/).*\/assets\/[^/]+\.js$`。改后须重建 `excalidraw-app` 产物（`build/sw.js` 里应能看到 `{allowlist:[/^\/(\?|$)/]}`） |

---

## 12. 需要长期记住的四句话

1. **`compareVersions` 有两份**（`merge.mjs` / `reconcile.ts`），改一处必须改另一处。
2. **文案有两套体系**：app 侧 `strings.ts`，管理台 `i18n.js`，都不进 `packages/excalidraw/locales`。
3. **上游商业入口已删，不要"修回来"**；从上游合并时冲突保留删除侧。
4. **验证靠四条腿**：`tsc` / `eslint` / 测试矩阵 / ego-browser 真机，少一条都不算完。
