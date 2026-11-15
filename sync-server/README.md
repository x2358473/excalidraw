# Excalidraw 账号同步服务（sync-server）

给 Excalidraw 开源版加"按账号同步"的最小后端：同一账号在任意设备打开同一画板，内容自动上云、自动合并。

**这不是 Excalidraw+**。没有团队/权限/评论/实时同屏，也没有收费。定位是"自己的云盘"。

- 零依赖：只用 Node 22.5+ 内置的 `node:sqlite`、`node:crypto`、`node:http`，没有 `npm install`，没有供应链。
- 服务端可读：按需求采用"明文 + 静态加密 + 严格授权"，不做端到端加密（管理员可查看，但没有权限的外部用户不可）。
- 合并语义与 Excalidraw 的实时协作完全一致：复用 `version` / `versionNonce` 的 LWW 规则。

---

## 1. 快速开始（本机）

```bash
cd sync-server
SYNC_MASTER_KEY=dev-key node src/server.mjs
# [sync] listening on http://127.0.0.1:3002  data=./data  at-rest=on
```

另开一个终端跑前端：

```bash
cd excalidraw
yarn install          # 首次
yarn start            # vite on :3001，已内置 /api -> :3002 代理
```

浏览器打开 <http://localhost:3001>：

1. 右上角点「本地模式」→ 注册账号（邮箱 + 8 位以上密码 + **邀请码**）。邀请码由管理员在 `http://localhost:3002/admin` 的「邀请码」页生成；`?invite=CODE` 链接会自动填好邀请码
2. 点「新建画板」→ 地址变成 `/?doc=<id>`
3. 随便画几笔，打开「我的画板」应能看到缩略图与更新时间
4. 换一台设备（或隐身窗口）用同一账号登录，打开同一个 `?doc=` 链接，内容一致

> 不登录、或 URL 里没有 `?doc=` 时，应用行为与原始开源版**完全一致**（单文档、只存本机）。

---

## 2. 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_PORT` | `3002` | 监听端口 |
| `SYNC_HOST` | `127.0.0.1` | 监听地址；容器内用 `0.0.0.0` |
| `SYNC_DATA_DIR` | `./data` | SQLite 与文件目录 |
| `SYNC_MASTER_KEY` | 空 | 设置后对元素、图片、历史快照做 AES-256-GCM 静态加密。**上线必设，且不要更换**（换了旧数据读不出来） |
| `SYNC_ALLOW_REGISTRATION` | `true` | 注册总闸：设为 `false` 后即使持有有效邀请码也无法注册。注册本身始终需要邀请码（管理台「邀请码」页生成） |
| `SYNC_COOKIE_SECURE` | `0` | HTTPS 下设为 `1` |
| `SYNC_SESSION_TTL_DAYS` | `30` | 会话有效期 |
| `SYNC_MAX_REVS` | `10` | 每文档保留的历史快照数 |
| `SYNC_MAX_BODY_MB` | `16` | 单请求上限 |
| `SYNC_SQLITE_SYNCHRONOUS` | `FULL` | `FULL` = 断电不丢已提交事务；`NORMAL` 更快但可能丢最后几次提交 |
| `SYNC_CORS_ORIGIN` | 空 | 只有前后端**不同源**时才需要（如 `http://localhost:3001`） |
| `SYNC_LOG_REQUESTS` | `false` | 打请求日志 |
| `SYNC_ADMIN_TOKEN` | 空 | 应急管理员令牌（兜底，删光管理员账号也能进）。同时可作为 `X-Admin-Token` 头供脚本/CI 调用 |
| `SYNC_ADMIN_EMAIL` | 空 | 启动时把该账号提升为管理员；账号不存在且给了密码则自动创建 |
| `SYNC_ADMIN_PASSWORD` | 空 | 配合 `SYNC_ADMIN_EMAIL`，仅在账号不存在时用于首次创建（至少 8 位） |
| `SYNC_PUBLIC_APP_URL` | 空 | 前端站点地址（如 `https://draw.example.com`），只用于管理台里“打开画板”的链接 |
| `SYNC_TRUST_PROXY` | `false` | 放在反代后面设为 `1`，否则审计日志里客户端 IP 全是 `127.0.0.1`、限流会按同一个 IP 计数 |
| `SYNC_MAX_FILE_MB` | `4` | 单张图片上限（前端也卡 4 MiB） |
| `SYNC_COOKIE_NAME` / `SYNC_COOKIE_SAMESITE` | `excalidraw_sid` / `Lax` | 会话 cookie 名与 SameSite（`Lax`/`Strict`/`None`） |
| `SYNC_SNAPSHOT_EVERY` | `5` | 每 N 个版本写一次历史快照 |
| `SYNC_DELETED_ELEMENT_TTL_DAYS` | `7` | 删除墓碑保留天数 |
| `SYNC_APP_STATE_KEYS` | `viewBackgroundColor,gridSize` | 参与同步的 appState 键（逗号分隔） |
| `SYNC_LOGIN_RATE_LIMIT` / `..._WINDOW_MINUTES` | `20` / `5` | 登录限流（按 IP） |
| `SYNC_REGISTER_RATE_LIMIT` / `..._WINDOW_MINUTES` | `10` / `10` | 注册限流（按 IP） |
| `SYNC_SCRYPT_N` / `_R` / `_P` / `_KEYLEN` | `16384` / `8` / `1` / `32` | 密码哈希成本（只影响新密码） |
| `SYNC_ADMIN_COOKIE_NAME` / `SYNC_ADMIN_SESSION_HOURS` | `excalidraw_admin` / `12` | 管理台 cookie 与登录有效期 |
| `SYNC_ADMIN_LOGIN_RATE_LIMIT` / `..._WINDOW_MINUTES` | `10` / `10` | 管理台登录限流 |
| `SYNC_ADMIN_PAGE_SIZE_MAX` | `200` | 管理台列表单页上限 |

以上是常用项；**全部 37 个参数（含默认值、构建期参数、nginx 配置、备份与升级）见 [`DEPLOY.md`](./DEPLOY.md)**。每个参数都能用 `-e` 直接传，不传就用默认值。

前端一侧只有一个变量：`VITE_APP_SYNC_URL`。

- 空字符串（默认）＝ 同源 `/api`，由 vite（开发）或 nginx（生产）代理。**推荐**，因为 cookie 是第一方 cookie，不需要 CORS。
- 填完整地址（如 `https://sync.example.com`）＝ 跨源调用，需要同时设置服务端的 `SYNC_CORS_ORIGIN`，且 cookie 要 `SYNC_COOKIE_SECURE=1` + HTTPS。

---

## 3. 部署

> 完整部署手册（参数总表、nginx TLS 反代、备份/恢复、升级回滚、排障速查）见 [`DEPLOY.md`](./DEPLOY.md)。本节只讲镜像本身。

### 3.1 打包成镜像（一个镜像＝整个产品）

一个容器、一个端口，里面同时提供三样东西：

| 路径 | 内容 | 说明 |
| --- | --- | --- |
| `/` | 前端 SPA（构建产物 `excalidraw-app/build`） | hash 路由；未知路径回落 `index.html`，缺失的 `/assets/*.js` 返回 404 |
| `/api/*` | 同步 API | 会话 cookie |
| `/admin` | 管理台 SPA | 没有 `admin/dist` 时退回单文件页 `src/admin.html` |

镜像里**没有 nginx**、不监听 443、不改写 URL：TLS 与路由交给外部反代，它只需要一条 `proxy_pass`（见 3.2）。同源是硬要求（cookie 是 `SameSite=Lax`），一体镜像天然满足；拆成两个源反而会掉登录。

构建时要注意**上下文是仓库根**（前端在 `sync-server/` 之外）：

```bash
docker build -f sync-server/Dockerfile -t excalidraw:0.1 .

docker run -d --name excalidraw \
  --restart unless-stopped \
  -p 127.0.0.1:3002:3002 \
  -v sync-data:/data \
  -e SYNC_MASTER_KEY="$(openssl rand -base64 32)" \
  -e SYNC_COOKIE_SECURE=1 \
  -e SYNC_PUBLIC_APP_URL=https://draw.example.com \
  excalidraw:0.1
```

用 compose 更省事（参数集中在 `.env` 里，构建上下文已配好 `..`）：

```bash
cd sync-server
cp .env.example .env       # 填 SYNC_MASTER_KEY，其余按需
docker compose up -d --build
docker compose logs -f
```

镜像里发生了什么：

- **阶段 1 `web`**：`node:24-bookworm-slim` + yarn 1.22.22，跑 `yarn build:packages && yarn build:app` → `/repo/excalidraw-app/build`。
- **阶段 2 `admin`**：`npm ci && npm run build` → `/admin/dist`。
- **阶段 3 运行时**：只拷 `src/`、`admin/dist`、`web/` 和 `package.json`，**零依赖**（运行时不需要 `node_modules`），非 root（`node`，uid 1000），根文件系统可 `read_only`（compose 里已开）。
- 静态文件缓存策略：`/assets/**`（vite 加了 content hash）→ `max-age=31536000, immutable`；`index.html` / `sw.js` / `manifest.webmanifest` → `no-store`；其余（字体、图标）→ 1 小时。
- 内置 `HEALTHCHECK`（打 `/api/health`）与 `STOPSIGNAL SIGTERM`：`docker stop` 时先停止收新连接、等正在进行的请求结束、再 `db.close()` 让 WAL 落盘（实测 197KB 的 `sync.db-wal` 会被 checkpoint 到 0）。

数据都在卷里：`/data/sync.db`（WAL 模式，元素/账号/审计）+ `/data/files/<docId>/`（图片，已加密）

- `/data/thumbs/`（缩略图，已加密）。用命名卷时 Docker 会按镜像里的 uid 初始化目录；如果改用宿主机目录挂载，先 `mkdir -p ./data && sudo chown -R 1000:1000 ./data`。

**只想要后端？** `-e SYNC_WEB_DIR=` 置空即可：`/` 不再托管前端（返回 JSON 404），`/api` 与 `/admin` 照旧。前端可以交给 CDN 或另一个容器——但**必须同源**，否则 cookie 会被浏览器丢掉。

#### 用 podman 构建（Windows/WSL 实测）

镜像与 docker 产出的等价，但 podman 走 buildah，有三处差异（podman 5.8.2 + WSL2 实测）：

1. **镜像里的 `HEALTHCHECK` 会被丢掉**（buildah 不支持该指令，`podman image inspect` 里 `Config.Healthcheck` 是 `null`）。所以 `docker-compose.yml` 里另外写了一份 `healthcheck:`——`docker compose` 和 `podman-compose` 都以它为准。裸 `podman run` 需要自己补：

   ```bash
   podman run -d --name excalidraw -p 3402:3002 \
     --health-cmd "node -e \"fetch('http://127.0.0.1:3002/api/health').then(r=>process.exit(r.ok?0:1))\"" \
     -e SYNC_MASTER_KEY=... excalidraw:local
   ```

2. **构建上下文必须带两个 `.env`**：`scripts/buildPackage.js` 同时解析 `.env.development` 与 `.env.production`，缺一个 `yarn build:packages` 就报 `ENOENT … /.env.development` 并让整层构建失败。Dockerfile 已经把两个都 COPY 进去，`.dockerignore` 里也放行了；自己改 COPY 列表时别漏。

3. **端口发布在 Windows 的 `localhost` 上不通**：`podman machine`（WSL2）把发布端口转给虚拟机，Windows 侧只有 `wslrelay.exe` 在 `[::1]` 上监听，实测 `curl http://localhost:3402` 是空响应。用虚拟机 IP 访问即可：

   ```powershell
   $ip = (podman machine ssh "ip -4 -o addr show eth0 | awk '{print `$4}' | cut -d/ -f1")
   curl "http://$ip`:3402/api/health"
   ```

   真实部署（Linux 上的 docker/podman，或外部反代转发）不受影响。

实测数据：镜像 `excalidraw:local` **251 MB**；首次构建约 9 分钟（`yarn install` 137s + `build:packages` 87s + `build:app` 41s + `npm ci` 40s），只改前端后重建约 3 分钟（yarn 层命中缓存，只重跑两个 build）。

#### 参数怎么传（四个容易踩的点）

| 类别 | 变量 | 什么时候生效 |
| --- | --- | --- |
| 运行时 | 全部 `SYNC_*`（含 `SYNC_WEB_DIR`） | 容器启动时读环境变量，改完 `docker compose up -d` 即可 |
| 构建时 | `VITE_APP_SYNC_URL`、`VITE_APP_DISABLE_SENTRY` | 会被**打进 JS 字面量**，必须重新构建镜像才生效 |
| 构建期 ARG | `NODE_IMAGE`、`BUILD_NODE_IMAGE`、`NPM_REGISTRY`、`SYNC_VERSION` | `docker build --build-arg` / compose 的 `build.args` |
| 敏感值 | `SYNC_MASTER_KEY` | 只走运行时环境变量，**永远不要写进 Dockerfile/ARG/镜像层** |

1. `docker compose` **不会**把 shell 里的变量自动透传进容器。`docker-compose.yml` 的 `environment:` 里逐条列了 20 个变量，`${VAR:-默认}` 只是从 shell 或同目录 `.env` 取值；新增参数必须在 compose 里加一行，否则容器里看不到。
2. `SYNC_MASTER_KEY` 用了 `${SYNC_MASTER_KEY:?...}`：没设置会**直接报错退出**，而不是悄悄用空 key 明文落盘。
3. 数值/布尔在 compose 里一律加引号（YAML 会把 `3002` 解析成整数、`on` 解析成布尔）；服务端的布尔接受 `1|true|yes|on`（大小写无关）。
4. 会话 cookie 是 `SameSite=Lax`：**前后端必须同源**。反代如果挂在子路径或别的域名， cookie 会被浏览器丢弃，表现为「登录成功但刷新又变未登录」。同源时 `VITE_APP_SYNC_URL` 留空。
5. `VITE_APP_SYNC_URL` 在 `.env.production` 里是**注释掉的**：vite 让 .env 文件的值优先于 shell 环境，写个空值进去会让 `--build-arg` 被静默忽略。要跨源构建就临时取消注释并填值，或者干脆保持同源（推荐）。

### 3.2 外部反代（只要一条 `proxy_pass`）

因为容器自己就提供 `/`、`/api`、`/admin`，反代只需要把整个站点转发过去：

```nginx
server {
    listen 443 ssl;
    server_name draw.example.com;

    client_max_body_size 16m;   # 与 SYNC_MAX_BODY_MB 对齐，否则大图 413

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;    # 首次同步大画板 + 解密要时间
    }
}
```

如果你把 `SYNC_WEB_DIR` 置空、前端交给 nginx 自己托管，那就退回三个前缀：

```nginx
    location / { root /var/www/excalidraw; try_files $uri $uri/ /index.html; }
    location /api/ { proxy_pass http://127.0.0.1:3002; proxy_set_header Host $host; }
    location /admin { proxy_pass http://127.0.0.1:3002; proxy_set_header Host $host; }
```

这样浏览器只访问一个 origin，cookie 天然是第一方的，也不用配 CORS。同步容器本身保持 `-p 127.0.0.1:3002:3002`，不要直接暴露到公网。

### 3.3 备份

```bash
# 一致性快照（VACUUM INTO，不会拿到半个事务），浏览器里点“下载备份”等价于：
curl -H "X-Admin-Token: $SYNC_ADMIN_TOKEN" -o sync.db https://your.host/api/admin/backup
# 或直接
sqlite3 data/sync.db "VACUUM INTO 'data/backups/sync-$(date +%F).db'"
```

备份文件可以放同步盘；**数据库本身不要放在 OneDrive / Dropbox / NFS / SMB 上**——那是 SQLite 损坏最常见的原因。

### 3.4 管理台（`/admin`）

管理台是**独立的 Vue 3 前端**（Element Plus 组件库 + ECharts 图表），构建产物由同一个进程在 `/admin/` 下托管，因此同源、无 CORS、无外部 CDN。

先构建一次（只需要在首次部署或改前端后执行）：

```bash
npm --prefix admin ci      # 装依赖
npm --prefix admin run build   # 产出 admin/dist
node src/server.mjs
```

没有构建产物时 `/admin` 会自动退回到内置的**零依赖单文件页面**（功能少一些，但不用装任何东西）。

**登录方式有两种**：

1. **管理员账号**（推荐）：启动时设置

   ```bash
   SYNC_ADMIN_EMAIL=you@example.com SYNC_ADMIN_PASSWORD='至少8位'
   ```

   账号不存在会自动创建并标记为管理员；已存在则被提升为管理员。之后在 `/admin` 用邮箱+密码登录。任一管理员也可以在「用户」页把别的账号设为管理员（**最后一个管理员无法被降级或删除**，避免把自己锁在门外）。

2. **应急令牌**：`SYNC_ADMIN_TOKEN`，用令牌登录或在脚本里带 `X-Admin-Token` 头。即使所有管理员账号被删，它依然可用。

| 页签 | 能做什么 |
| --- | --- |
| 概览 | 用户/画板/元素/图片/活跃会话/**可用邀请码**计数、四层存储占用、近 7/30/90 天的注册/建档/编辑/登录折线图、最近更新的画板 |
| 用户 | 搜索分页；重置密码（返回一次性明文密码并踢掉该账号所有会话）、强制下线、设为/取消管理员、删除（连带画板与磁盘文件） |
| 邀请码 | 生成邀请码（备注、可使用次数 1–1000、有效期 0–3650 天）、复制邀请码、复制注册链接（`SYNC_PUBLIC_APP_URL?invite=CODE`）、吊销；按状态筛选，显示已用次数与最近使用者 |
| 画板 | 按名称或所有者搜索；版本号、元素数、图片体积；`SYNC_PUBLIC_APP_URL` 设置后可一键打开；删除（连带图片、缩略图、历史） |
| 审计日志 | 所有管理动作（登录、重置密码、下线、改角色、删用户/画板、注册开关、生成/吊销邀请码、邀请码注册）都落库，记录操作者、对象、来源 IP、时间 |
| 设置 | 开放/关闭注册（热生效并写入 `meta` 表，重启后保持；显式设置 `SYNC_ALLOW_REGISTRATION` 时以环境变量为准）、下载备份、静态加密状态、数据目录 |

**注册流程**：管理台生成邀请码（或用 `X-Admin-Token` 调 `POST /api/admin/invites`）→ 把 `https://<站点>/?invite=ABCD-EFGH-JKLM` 发给对方 → 对方在画板页注册时邀请码自动填好，注册出来的账号一律是普通用户（`role='user'`），**不能**登录管理台。邀请码字母表去掉了 `O/0/I/1`，输入时不区分大小写、可以省略连字符；同一条码在「次数/有效期/吊销」任一条件失效后立即不可用，而一次失败的注册（邮箱格式错、密码太短、邮箱已被占用）**不会**消耗次数。

**本地开发管理台**（热更新，代理到 3002）：

```bash
node src/server.mjs                 # 终端 1
npm --prefix admin run dev          # 终端 2 → http://127.0.0.1:5180/admin/
```

**界面语言**：右上角可切中文 / English，选择存在 `localStorage`（键 `excalidraw-admin-locale`），首次访问按 `navigator.language` 自动判断；时间格式跟着语言走。文案集中在 `admin/src/i18n.js`，新增字段只需加一对键，不用改组件。

**前端构建**：组件按需引入（`unplugin-vue-components` + `ElementPlusResolver`），五个页签都是 `defineAsyncComponent` 异步加载，ECharts 单独成 chunk——登录壳 JS 约 365 kB（gzip 130 kB），不会为首屏加载图表和全部组件。

**跑前端单测**：

```bash
npm --prefix admin test        # vitest run：i18n / 格式化 / api 封装 / 登录 / 用户页 / 邀请码页
npm --prefix admin run test:watch
```

机器调用不需要登录，带上令牌即可：

```bash
curl -H "X-Admin-Token: $SYNC_ADMIN_TOKEN" http://127.0.0.1:3002/api/admin/overview
curl -H "X-Admin-Token: $SYNC_ADMIN_TOKEN" "http://127.0.0.1:3002/api/admin/users?q=ada&page=1&size=25"
curl -H "X-Admin-Token: $SYNC_ADMIN_TOKEN" -X POST http://127.0.0.1:3002/api/admin/users/<id>/reset-password
curl -H "X-Admin-Token: $SYNC_ADMIN_TOKEN" "http://127.0.0.1:3002/api/admin/audit?action=user.set-role"
curl -H "X-Admin-Token: $SYNC_ADMIN_TOKEN" -X POST -H "Content-Type: application/json" \
  -d '{"note":"产品组 3 月","maxUses":1,"expiresInDays":7}' http://127.0.0.1:3002/api/admin/invites
```

既没设令牌、也没有任何 `role='admin'` 的账号时，`/admin` 仍会打开，但只显示“未启用”提示，所有管理接口返回 401/404——默认安装不会暴露任何管理能力。

**安全说明**：管理台没有开放注册入口，权限完全由 `role` 决定；登录限流 10 次/10 分钟/IP；会话 12 小时（令牌）或 30 天（账号，跟随 `SYNC_SESSION_TTL_DAYS`）。CSP 为 `default-src 'self'`，不含任何远程域名。

---

## 4. 协议（够看懂实现即可）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/register` | `{email,password,invite}` → 建号 + 设 cookie；缺码/码无效/用尽/过期/吊销统一 `400 invalid_invite`，另见 `409 email_taken`、`400 weak_password`、`403 registration_closed` |
| POST | `/api/auth/login` | 同上，失败返回 `invalid_credentials` |
| POST | `/api/auth/logout` | 清 cookie |
| GET | `/api/auth/me` | `{user}` 或 `{user:null}`（未登录不是 401，方便前端探测） |
| GET | `/api/docs?q=` | 列表：名称、rev、元素数、是否有缩略图 |
| POST | `/api/docs` | 新建，`{name}` |
| PATCH | `/api/docs/:id` | 改名 |
| DELETE | `/api/docs/:id` | 删除（连带图片与历史） |
| GET | `/api/docs/:id?since=N` | 取文档；`since` 只返回该 rev 之后变动的元素 |
| POST | `/api/docs/:id/sync` | `{baseRev, elements[], appState}` → `{rev, elements[], appState, overwritten}` |
| POST | `/api/docs/:id/files` | `{files:[{id,mimeType,dataURL}]}` → `{savedFiles, erroredFiles}` |
| POST | `/api/docs/:id/files/get` | `{ids}` → `{files:[{id,mimeType,dataURL}], erroredFiles}` |
| GET | `/api/docs/:id/files/:fileId` | 原始字节（带 `CSP: sandbox`，防止上传的 SVG 当文档执行） |
| POST/GET | `/api/docs/:id/thumb` | 缩略图（客户端用 `exportScene` 渲染后上传） |
| GET | `/api/docs/:id/revs` | 历史版本列表 |
| POST | `/api/docs/:id/restore/:rev` | 回滚到某个 rev（会把元素版本号 +1，压过所有客户端） |

管理接口（`/api/admin/*`，需管理员会话或 `X-Admin-Token`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/admin/login` | `{token}` → 令牌登录（12h cookie） |
| GET | `/api/admin/session` | `{enabled, authenticated, actor, via}` |
| GET | `/api/admin/overview` | 计数、存储占用、最近画板 |
| GET | `/api/admin/stats?days=` | 按天时间序列（7–180 天） |
| GET | `/api/admin/users?q=&page=&size=` | 用户列表（含 role） |
| PATCH | `/api/admin/users/:id` | `{role}` 升降管理员（最后一个管理员不可降级） |
| POST | `/api/admin/users/:id/reset-password` | 返回一次性明文密码并清空该账号会话 |
| POST | `/api/admin/users/:id/logout` | 强制下线 |
| DELETE | `/api/admin/users/:id` | 删除账号及其画板、图片 |
| GET | `/api/admin/docs?q=&page=&size=` | 画板列表（跨所有者） |
| DELETE | `/api/admin/docs/:id` | 删除画板及图片、缩略图、历史 |
| GET | `/api/admin/audit?action=&page=` | 审计日志 |
| GET | `/api/admin/invites?status=&page=&size=` | 邀请码列表（`status` = active/used/expired/revoked），附 `active` 可用数 |
| POST | `/api/admin/invites` | `{note,maxUses,expiresInDays}` → `{invite:{code,display,link,…}, active}`；`maxUses` 1–1000、`expiresInDays` 0–3650（0 = 永不过期） |
| DELETE | `/api/admin/invites/:code` | 吊销（幂等：已吊销返回 `revoked:false`） |
| POST | `/api/admin/settings` | `{allowRegistration}` |
| GET | `/api/admin/backup` | 下载一致性快照（`VACUUM INTO` 后的 `.db`） |

### 合并规则（与 `packages/excalidraw/data/reconcile.ts` 一致）

```
version 大者胜；
version 相同则 versionNonce 小者胜；
等价于同一元素在两端的确定性全序，不依赖时钟。
```

`sync` 只回传**该客户端 baseRev 之后变化过的元素**，所以一次保存的流量通常只有几百字节，而不是整幅画。

### 删除

删除在 Excalidraw 里就是"版本号 +1 且 `isDeleted:true`"的元素，服务端把它们当普通元素存下来（墓碑），因此离线一周的客户端回来也压不过墓碑——不会"诈尸"。客户端只推送 24 小时内删除的元素（`DELETED_ELEMENT_TIMEOUT`），服务端永久保留墓碑（每个几百字节）。

---

## 5. 安全模型

三道必须守住的边界，其余刻意放松（个人/家庭项目）：

| 边界 | 做法 |
| --- | --- |
| 未登录 | 所有 `/api/docs*` 都要 session；cookie `HttpOnly` + `SameSite=Lax`（写操作是 JSON，跨站表单发不出来 → 天然 CSRF 防护） |
| 横向越权 | 每个路由都按 `owner_id` 校验；文档 id 为 UUIDv4 不可猜；"不存在"和"不是你的"统一返回 404 |
| 外部窃取 | 传输 TLS；静态加密（`SYNC_MASTER_KEY`，AES-256-GCM，覆盖元素 payload、图片、快照）；密码 scrypt(N=16384,r=8,p=1) + 登录限流；session token 只存 sha256 |
| 上传文件 XSS | 图片响应带 `Content-Security-Policy: sandbox; default-src 'none'` 与 `nosniff` |

**不做**的：邮箱验证、密码策略、二次验证、审计日志、端到端加密。管理员（能读 `SYNC_MASTER_KEY` 的人）可查看所有内容——这是需求明确允许的。

`SYNC_MASTER_KEY` 只保护"数据库文件/备份被别人拷走"这一种情况；拿到整机 root 的人仍然能解。

---

## 6. 已知限制

1. **没有实时协作**（两人同屏拖同一个框）。需要的话另起 WS 中继，把 `VITE_APP_WS_SERVER_URL` 指过去即可。
2. **整包 vs 增量**：`sync` 已是增量（按 rev 取变化元素），但**元素本身仍是整条 JSON**；单文档上万元素时，首次拉取会有几 MB。
3. **静默覆盖**：同一元素被两台设备同时改，输的一方改动消失（LWW 固有）。`sync` 返回 `overwritten` 计数，前端会提示，历史版本可回滚。
4. **单实例**：`node:sqlite` 一个库文件只能一个写进程。要横向扩容得换 Postgres（数据访问都收在 `src/db.mjs`）。
5. **缩略图由客户端生成**：服务端不跑 headless canvas。所以列表在"从未用桌面端打开过"的画板上会没有缩略图。
6. 历史快照每 5 个 rev 存一次（`rev % 5 === 1`），最多保留 `SYNC_MAX_REVS` 份，整包 gzip 存储。

---

## 7. 测试

```bash
cd sync-server
node test/api.test.mjs           # 40 项：鉴权、越权、合并、文件、缩略图、历史、删除
TEST_PLAINTEXT=1 node test/api.test.mjs   # 不开静态加密的同一套用例
node test/convergence.test.mjs    # 两台设备收敛：并发编辑 / 删除诈尸 / 最终一致
node test/admin.test.mjs          # 48 项：令牌登录 + 单文件页后备（SYNC_ADMIN_TOKEN 模式）
node test/admin-console.test.mjs  # 50 项：SPA 托管/CSP/缓存、账号登录、RBAC、最后管理员保护、审计、统计、备份
node test/admin-assets.test.mjs   # 静态资源：每个 chunk 可下载、CSP、immutable 缓存、缺失 chunk 必须 404
npm --prefix admin test           # 40 项前端单测（vitest + jsdom）
```

每个脚本都会自起一个临时数据目录的服务实例，跑完即清理，不碰 `./data`。

`admin-console.test.mjs` 同时是"没有构建产物就退回单文件页"这一行为的回归测试：它跑的是 `admin/dist`，删掉 dist 后相关断言会失败。
