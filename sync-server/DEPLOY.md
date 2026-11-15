# 部署手册（Docker / Podman）

面向"自己搭一台给团队或家人用"的场景。读这一份就够：拓扑、参数、nginx TLS 反代、备份、升级、排障。

- 代码结构、同步语义、本地开发看 [`DEVELOPMENT.md`](../DEVELOPMENT.md)
- API 协议、安全模型、管理台细节看 [`README.md`](./README.md)

---

## 1. 拓扑：一个容器就是整个产品

```
              ┌──────────────────────────────┐
  浏览器 ─────▶│ nginx（你已有的，做 TLS 终止）│
              └──────────────┬───────────────┘
                             │  proxy_pass http://127.0.0.1:3002  （同源！）
                             ▼
              ┌──────────────────────────────┐
              │ excalidraw-sync（本镜像）      │
              │  /      前端 SPA（静态文件）   │
              │  /api/  账号 + 画板同步 API    │
              │  /admin 管理台（Vue3 SPA）     │
              │  node:22 + node:sqlite        │
              └──────────────┬───────────────┘
                             ▼
                      /data（卷：sync.db + files/ + thumbs/）
```

- 镜像里**没有 nginx**，不监听 443，也不改写 URL —— TLS 和域名交给你的反代。
- 前端、API、管理台必须**同一个源**（同一个协议+域名+端口）。cookie 是 `SameSite=Lax`，拆成两个域名/端口会出现"登录成功但刷新就掉登录"。
- 单进程、单实例设计：SQLite + 内存限流。要横向扩展得换 Postgres 并把限流挪到 Redis（当前不支持）。

---

## 2. 前置条件

| 项 | 要求 |
| --- | --- |
| 容器运行时 | Docker 20.10+ / Podman 4+（本仓库在 Docker 29、Podman 5.8 上验证过） |
| 宿主机 | Linux x86_64/arm64，1 vCPU / 512 MB 起步，够 10~50 人用 |
| 磁盘 | 数据库不大，图片按需：`/data` 预留 5~20 GB |
| 域名 + 证书 | 反代用，例如 `draw.example.com`；证书可用 certbot / 你的 CA |
| 构建（可选） | 只有从源码构建才需要：Docker + 约 4 GB 磁盘、6~10 分钟 |

---

## 3. 五分钟跑起来（compose）

```bash
git clone <你的仓库> excalidraw && cd excalidraw/sync-server
cp .env.example .env

# 只改必要项：
#   SYNC_MASTER_KEY   ← openssl rand -base64 32
#   SYNC_ADMIN_EMAIL / SYNC_ADMIN_PASSWORD  ← 首次启动创建管理员
#   SYNC_PUBLIC_APP_URL=https://draw.example.com
vim .env

docker compose up -d --build      # 首次会构建镜像（约 6~10 分钟）
docker compose logs -f            # 看到 "[sync] listening on …" 即可
curl -s http://127.0.0.1:3002/api/health
# {"ok":true,"atRest":true,"registration":true,"web":true,"time":…}
```

然后照第 5 节配 nginx，浏览器打开 `https://draw.example.com` 就能建画板；`https://draw.example.com/admin` 用 `SYNC_ADMIN_EMAIL` 那个账号登录。**注册需要邀请码**：在管理台「邀请码」页生成一条（可设次数与有效期），把 `https://draw.example.com/?invite=ABCD-EFGH-JKLM` 发给对方即可。

> 纯 HTTP 试跑（没有 TLS）时要把 `SYNC_COOKIE_SECURE=0`，否则浏览器不会保存登录 cookie。

---

## 4. 参数总表

**全部参数都有默认值，不传就用默认。** 两种传法等价：

```bash
# A. compose：写进 sync-server/.env（compose 会读同目录 .env）
# B. docker run：直接 -e SYNC_XXX=值，只写想改的
docker run -d --name excalidraw -p 127.0.0.1:3002:3002 \
  -e SYNC_MASTER_KEY=... -e SYNC_ADMIN_EMAIL=me@example.com -e SYNC_ADMIN_PASSWORD=... \
  -v excalidraw-data:/data excalidraw:local
```

### 4.1 必填

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_MASTER_KEY` | 空 | **必须设置**。元素/图片/缩略图/快照的静态加密密钥（AES-256-GCM，字符串会 hash 成 32 字节）。有数据后**不可更换**。`openssl rand -base64 32` |

### 4.2 监听与数据

| 参数            | 默认        | 说明                                      |
| --------------- | ----------- | ----------------------------------------- |
| `SYNC_PORT`     | `3002`      | 容器内端口；compose 里 `ports` 用同一变量 |
| `SYNC_HOST`     | `127.0.0.1` | 裸跑默认只听回环；镜像里固定 `0.0.0.0`    |
| `SYNC_DATA_DIR` | `./data`    | 容器里 `/data`，由 volume 承载            |

### 4.3 会话与 cookie

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_COOKIE_NAME` | `excalidraw_sid` | 会话 cookie 名 |
| `SYNC_COOKIE_SAMESITE` | `Lax` | `Lax` / `Strict` / `None`（`None` 必须 `Secure=1`） |
| `SYNC_COOKIE_SECURE` | `0`（compose 里 `1`） | 有 TLS 时必须 `1` |
| `SYNC_SESSION_TTL_DAYS` | `30` | 登录态有效期（天） |

### 4.4 请求与代理

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_MAX_BODY_MB` | `16` | 单个请求体上限，必须 ≤ 反代 `client_max_body_size` |
| `SYNC_MAX_FILE_MB` | `4` | 单张图片上限；前端也卡 4 MiB（要放大需同时改前端常量重建） |
| `SYNC_CORS_ORIGIN` | 空 | 只在前后端**不同源**时用，不推荐 |
| `SYNC_LOG_REQUESTS` | `0` | `1` = 打印每个请求 |
| `SYNC_TRUST_PROXY` | `0`（compose 里 `1`） | `1` = 相信 `X-Forwarded-For`/`X-Real-IP`。**放在反代后面必须开**，否则审计 IP 全是 `127.0.0.1`、限流把所有人当同一个 IP |

### 4.5 注册与登录限流（内存桶，按 IP）

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_ALLOW_REGISTRATION` | `true` | 注册总闸：`false`/`0` 后即使有有效邀请码也注册不了（也可在管理台热切换）。注册本身始终需要邀请码，见 4.7 下方说明 |
| `SYNC_LOGIN_RATE_LIMIT` | `20` | 登录尝试次数 |
| `SYNC_LOGIN_RATE_WINDOW_MINUTES` | `5` | 上面次数的窗口 |
| `SYNC_REGISTER_RATE_LIMIT` | `10` | 注册尝试次数 |
| `SYNC_REGISTER_RATE_WINDOW_MINUTES` | `10` | 上面次数的窗口 |

### 4.6 密码哈希（scrypt）

| 参数                 | 默认    | 说明                   |
| -------------------- | ------- | ---------------------- |
| `SYNC_SCRYPT_N`      | `16384` | CPU/内存成本（2 的幂） |
| `SYNC_SCRYPT_R`      | `8`     | block size             |
| `SYNC_SCRYPT_P`      | `1`     | 并行度                 |
| `SYNC_SCRYPT_KEYLEN` | `32`    | 派生密钥长度           |

哈希串里自带参数（`scrypt$N$r$p$salt$hash`），改这些只影响**新密码**，老账号照样能登录。

### 4.7 管理台 `/admin`

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_ADMIN_TOKEN` | 空 | 应急令牌。设置后可用 `X-Admin-Token` 头或「令牌」模式登录；平时可留空 |
| `SYNC_ADMIN_EMAIL` | 空 | 首次启动引导管理员（存在则升权，不存在则建号） |
| `SYNC_ADMIN_PASSWORD` | 空 | 配合上面的建号密码；建好后可删 |
| `SYNC_ADMIN_COOKIE_NAME` | `excalidraw_admin` | 管理台 cookie 名 |
| `SYNC_ADMIN_SESSION_HOURS` | `12` | 管理台登录有效期（小时） |
| `SYNC_ADMIN_LOGIN_RATE_LIMIT` | `10` | 管理台登录尝试次数 |
| `SYNC_ADMIN_LOGIN_RATE_WINDOW_MINUTES` | `10` | 上面次数的窗口 |
| `SYNC_ADMIN_PAGE_SIZE_MAX` | `200` | 列表接口单页上限 |
| `SYNC_PUBLIC_APP_URL` | 空 | 前端站点地址，如 `https://draw.example.com`。管理台「打开画板」和**邀请码的注册链接**都用它；留空则只能手抄邀请码 |

> **邀请码**：注册必须带邀请码，没有 `SYNC_*` 开关能放开这一点——`SYNC_ALLOW_REGISTRATION` 只是总闸。管理员在 `/admin` 的「邀请码」页（或 `POST /api/admin/invites`）生成：可设备注、可使用次数（1–1000）、有效期（0–3650 天，0 = 永久），生成后复制 `https://<SYNC_PUBLIC_APP_URL>/?invite=ABCD-EFGH-JKLM` 发给对方，对方打开就自动填好。用邀请码注册的账号一律是普通用户，进不了管理台。凭证泄漏时在列表里吊销（幂等），已注册的账号不受影响。

### 4.8 存储与同步语义

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_SQLITE_SYNCHRONOUS` | `FULL` | `FULL` 最稳 / `NORMAL` 更快 / `OFF` 不建议 |
| `SYNC_WEB_DIR` | 镜像内 `/app/web` | 置空 = 纯后端，不再托管前端 |
| `SYNC_MAX_REVS` | `10` | 每个画板保留的历史快照数（回滚用） |
| `SYNC_SNAPSHOT_EVERY` | `5` | 每 N 个版本写一次快照（`1` = 每次都写，写放大明显） |
| `SYNC_DELETED_ELEMENT_TTL_DAYS` | `7` | 删除墓碑保留天数（离线设备靠它不复活旧元素） |
| `SYNC_APP_STATE_KEYS` | `viewBackgroundColor,gridSize` | 参与同步的 appState 键，逗号分隔 |

### 4.9 构建期 / compose 专用（不进容器运行时）

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `SYNC_IMAGE` | `excalidraw:local` | 打出来的镜像 tag |
| `NODE_IMAGE` | `node:22-alpine` | 运行时基础镜像 |
| `BUILD_NODE_IMAGE` | `node:24-bookworm-slim` | 构建阶段基础镜像（yarn + vite 需要 glibc） |
| `NPM_REGISTRY` | `https://registry.npmjs.org/` | 管理台依赖走这个源 |
| `SYNC_VERSION` | `local` | 写进 OCI 标签 `image.version` |
| `TZ` | `UTC`（示例里 `Asia/Shanghai`） | 容器时区，影响审计日志时间显示 |
| `SYNC_BIND_ADDR` | `127.0.0.1` | 宿主机监听地址；反代在同机就保持回环 |
| `SYNC_PUBLISHED_PORT` | `3002` | 宿主机端口 |
| `SYNC_DATA_HOST_DIR` | `./data` | 想用宿主机目录存数据时用（替代命名卷） |

### 4.10 客户端（前端）里的小参数

这三个是**构建期常量**，改完必须重建镜像（`--build-arg`），不是 `-e`：

| 参数 | 默认 | 作用 |
| --- | --- | --- |
| `VITE_APP_SYNC_URL` | 空 = 同源 | 同步后端地址。**保持空**（同源） |
| `VITE_APP_SYNC_PROXY` | `http://127.0.0.1:3002` | 仅 dev server 的 `/api` 代理目标 |
| `VITE_APP_MAX_FILE_MB` | 见 `packages/common/src/constants.ts` | 前端本地文件上限，与 `SYNC_MAX_FILE_MB` 对齐 |

> `.env.production` 里的 `VITE_APP_SYNC_URL` 是注释掉的：vite 让 .env 文件优先于 shell 环境，写个空值进去会让 `--build-arg` 静默失效。

---

## 5. nginx TLS 反代（完整可用配置）

### 5.1 拿证书（certbot，二选一）

```bash
# 有 80 端口、域名已解析到本机
sudo certbot certonly --nginx -d draw.example.com

# 或者先只发证书（standalone 需要 80 空闲）
sudo certbot certonly --standalone -d draw.example.com
# 证书在 /etc/letsencrypt/live/draw.example.com/{fullchain.pem,privkey.pem}
```

### 5.2 站点配置

`/etc/nginx/conf.d/excalidraw.conf`：

```nginx
# ---------- HTTP：只做跳转与 ACME 校验 ----------
server {
    listen 80;
    listen [::]:80;
    server_name draw.example.com;

    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 301 https://$host$request_uri; }
}

# ---------- HTTPS：全部流量交给容器 ----------
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;                        # nginx < 1.25.1 用 listen 443 ssl http2;
    server_name draw.example.com;

    ssl_certificate     /etc/letsencrypt/live/draw.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/draw.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 1d;

    # HSTS：确认整站都能走 https 后再开，开了就不好回退
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # 与 SYNC_MAX_BODY_MB 对齐；小于它会出现 413
    client_max_body_size 16m;
    # 大画板首次同步 + AES 加解密，给它足够时间
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;

    # 关掉缓冲，前端是静态文件也没必要缓存到 nginx 层
    proxy_buffering off;

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_http_version 1.1;

        # 关键：让服务端拿到真实客户端 IP（配合 SYNC_TRUST_PROXY=1）
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  $host;

        # 不想要长连接可以省掉这两行
        proxy_set_header Connection        "";
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

### 5.3 要点

- **只配一条 `proxy_pass` 就够**：`/`、`/api/*`、`/admin` 全由同一个容器提供，不需要额外 location。
- **不要**在 nginx 里再压一层 `gzip`：镜像已经把 CSS/JS 打了 hash 长缓存，gzip 交给上游更省 CPU（想开也行，不影响功能）。
- **`client_max_body_size` ≥ `SYNC_MAX_BODY_MB`**，否则大图上传会被 nginx 直接 413。
- 反代在另一台机器上时：容器改 `SYNC_BIND_ADDR=0.0.0.0`，`proxy_pass` 指向那台机器的内网 IP，并在防火墙上只放行反代。
- 子路径部署（`https://example.com/draw/`）**当前不支持**：前端 `base` 固定 `/`，需要改 `excalidraw-app/vite.config.mts` 的 `base` 后重建。

---

## 6. 数据与备份

### 6.1 目录布局

```
/data
├── sync.db            # SQLite（WAL 模式）：账号、会话、画板元数据、元素、审计
├── sync.db-wal        # 运行中会有；优雅停止后会被 checkpoint 掉
├── sync.db-shm
├── files/<docId>/<fileId>   # 图片原始字节（已加密）
└── thumbs/<docId>           # 画板缩略图（已加密）
```

### 6.2 备份（三件套，缺一不可）

1. **数据库**：管理台「设置 → 下载备份」或

   ```bash
   curl -fsS -H "X-Admin-Token: $SYNC_ADMIN_TOKEN" \
     http://127.0.0.1:3002/api/admin/backup -o sync-$(date +%F).db
   ```

   它内部用 `VACUUM INTO`，**在线安全**，不需要停服。

2. **图片与缩略图**：`rsync -a /data/files /data/thumbs 备份机:/backup/`
3. **`SYNC_MASTER_KEY`**：单独保存在密码库里。**没有它，前两项都是乱码。**

cron 示例：

```cron
0 3 * * * cd /opt/excalidraw/sync-server && \
  curl -fsS -H "X-Admin-Token: $(cat /etc/excalidraw/admin-token)" \
    http://127.0.0.1:3002/api/admin/backup -o /backup/sync-$(date +\%F).db && \
  rsync -a --delete /var/lib/docker/volumes/excalidraw-sync_sync-data/_data/files /backup/files/ && \
  find /backup -name 'sync-*.db' -mtime +14 -delete
```

### 6.3 恢复

```bash
docker compose down                     # 先停
docker run --rm -v excalidraw-sync_sync-data:/data -v /backup:/backup alpine \
  sh -c 'rm -f /data/sync.db /data/sync.db-wal /data/sync.db-shm && cp /backup/sync-2026-11-15.db /data/sync.db && chown -R 1000:1000 /data'
docker compose up -d
```

`SYNC_MASTER_KEY` 必须与备份时一致，否则元素解不开（日志会出现 `seal: bad tag` 之类）。

---

## 7. 升级与回滚

```bash
cd /opt/excalidraw && git pull
cd sync-server
docker compose build                     # 或 docker compose up -d --build
docker compose up -d                     # 滚动替换，停机 1~3 秒
docker compose logs -f --tail=50
curl -s http://127.0.0.1:3002/api/health
```

- **数据库迁移是自动的**：`db.mjs` 启动时 `CREATE TABLE IF NOT EXISTS` + 必要的 `ALTER TABLE`，老库直接能被新版本打开。升级前仍建议先备份（第 6 节）。
- 回滚：给每次构建打 tag（`SYNC_IMAGE=excalidraw:2026-11-15 docker compose build`），回滚时把 `SYNC_IMAGE` 指回旧 tag 再 `up -d`。**注意新版本可能已写过新列，回滚到很旧的版本前先从备份恢复。**
- `SYNC_MASTER_KEY` 不要随版本变。

---

## 8. 其它部署形态

| 形态 | 做法 | 适用 |
| --- | --- | --- |
| 一体（推荐） | 本文档 | 单机自建 |
| 纯后端 + 前端放 CDN | `SYNC_WEB_DIR=` 置空，前端单独托管 | 前端走 CDN/对象存储；**必须与 API 同源**（同域名反代） |
| 反代在另一台机器 | `SYNC_BIND_ADDR=0.0.0.0` + 内网 IP | 已有统一入口网关 |

---

## 9. 排障速查

| 症状 | 常见原因 | 处理 |
| --- | --- | --- |
| 登录成功，刷新就掉登录 | cookie 没被保存：`SYNC_COOKIE_SECURE=1` 但走的是 http；或前后端不同源 | 要么上 TLS，要么临时 `SYNC_COOKIE_SECURE=0`；确保同源 |
| 上传图片 413 | nginx `client_max_body_size` 小于 `SYNC_MAX_BODY_MB` | 两边对齐（默认 16m） |
| 审计日志里 IP 全是 `127.0.0.1` | 没开 `SYNC_TRUST_PROXY` | 设 `1` 并确认 nginx 传了 `X-Forwarded-For` |
| `/admin` 打不开 / 401 | 没设 `SYNC_ADMIN_EMAIL/PASSWORD` 也没设 `SYNC_ADMIN_TOKEN` | 补一个；或检查密码是否被改过 |
| 登录报 `too many attempts` | 触发了限流（默认 20 次/5 分钟/IP） | 等窗口过去，或调 `SYNC_LOGIN_RATE_*`；注意开了 trust proxy 才不会全员共享一个桶 |
| `/` 返回 404 JSON | `SYNC_WEB_DIR` 为空或目录里没有 `index.html` | 用完整镜像，或把前端产物挂进去 |
| 元素回来了但图片是空白 | `/data/files` 丢了，或 master key 换了 | 从备份恢复 files + 用原 key |
| `sync.db-wal` 一直很大 | 长期没有 checkpoint（进程被杀） | 正常 `docker stop` 会 checkpoint；也可 `docker compose restart` |
| 容器起来就退出，日志 `unable to open database file` | bind-mount 的宿主机目录属主是 root，容器内是 uid 1000 | `sudo chown -R 1000:1000 <目录>`，或改用命名卷 |
| 容器起不来且日志只有一行 | 多半是 `SYNC_MASTER_KEY` 没设（compose 的 `:?` 守卫）或端口被占 | 看 `docker compose logs` |

健康检查：

```bash
curl -s http://127.0.0.1:3002/api/health
# {"ok":true,"atRest":true,"registration":true,"web":true,"time":…}
# atRest=false 说明没设 SYNC_MASTER_KEY（数据是明文落盘的）
# web=false    说明 SYNC_WEB_DIR 没指到前端产物
```

---

## 10. 从源码构建

### 10.1 本机

```bash
cd excalidraw                      # 仓库根！构建上下文是根目录
docker build -f sync-server/Dockerfile -t excalidraw:local .
# 或：cd sync-server && docker compose build
```

首次约 6~10 分钟：`yarn install` → `build:packages` → `build:app` → 管理台 `npm ci && build`。产物镜像约 **250 MB**（运行时零 `node_modules`，非 root，可 `read_only`）。

### 10.2 在另一台 Linux 服务器上构建（推荐：CPU 多、网络好）

本机是 Windows / WSL 的 podman 时，构建慢、端口发布还有坑；把源码传到局域网 Linux 机器上构建更省事。下面这套在 **Windows 10/11 + OpenSSH + Ubuntu 24.04 + Docker 29 的实测链路**上跑通过（镜像 364 MB，增量重建 ~1 分钟）。

**① 打包源码（Windows，PowerShell）**

Windows 默认没有 `rsync`，用系统自带的 `tar.exe` + `scp`：

```powershell
cd E:\gitea
$ex = @(
  'excalidraw/node_modules','excalidraw/.git','excalidraw/excalidraw-app/build',
  'excalidraw/sync-server/admin/node_modules','excalidraw/sync-server/admin/dist',
  'excalidraw/sync-server/data','excalidraw/.tmp-*',
  'excalidraw/packages/excalidraw/dist','excalidraw/packages/element/dist',
  'excalidraw/packages/common/dist','excalidraw/packages/math/dist',
  'excalidraw/packages/utils/dist','excalidraw/packages/laser-pointer/dist'
)
$args = @('-czf','E:\gitea\.tmp-src.tar.gz','-C','E:\gitea')
foreach ($e in $ex) { $args += '--exclude'; $args += $e }
$args += 'excalidraw'
& tar.exe @args                      # 约 50 MB

scp E:\gitea\.tmp-src.tar.gz xz:/tmp/excalidraw-src.tar.gz
```

**② 解包并准备基础镜像（Ubuntu）**

```bash
ssh xz
rm -rf /opt/build/excalidraw && mkdir -p /opt/build
tar -xzf /tmp/excalidraw-src.tar.gz -C /opt/build
cd /opt/build/excalidraw
```

如果这台机器**连不上 Docker Hub**（国内机房很常见，症状是 `failed to fetch anonymous token … connect: connection refused`），要先从能用的镜像站把两个基础镜像拉下来并改成标准名：

```bash
for img in library/node:22-alpine library/node:24-bookworm-slim; do
  docker pull docker.m.daocloud.io/$img
  docker tag  docker.m.daocloud.io/$img ${img#library/}
done
docker images | grep '^node'
```

> 本仓库的 `sync-server/Dockerfile` 特意**没有** `# syntax=docker/dockerfile:1.7` —— 那一行会让构建先去 Hub 拉 Dockerfile 前端镜像。文件里只用 `--mount=type=cache`，默认前端就够。

**③ 构建**

```bash
docker build -f sync-server/Dockerfile -t excalidraw:$(date +%Y%m%d) --build-arg SYNC_VERSION=$(date +%Y%m%d) .
docker images | grep excalidraw
```

首次含 `yarn install` 约 5~8 分钟；只改 `sync-server/src/**` 时命中缓存，约 1 分钟。

**④ 拿去用**

```bash
# A. 直接在这台机器上跑
cd /opt/build/excalidraw/sync-server && docker compose up -d

# B. 导出镜像，拷回目标机器
docker save excalidraw:20261115 | gzip -1 > excalidraw.tar.gz
scp excalidraw.tar.gz target:/tmp/ && ssh target 'gunzip -c /tmp/excalidraw.tar.gz | docker load'
```

**⑤ 想用宿主机目录存数据时（易踩）**

```bash
mkdir -p /opt/excalidraw-data
chown -R 1000:1000 /opt/excalidraw-data     # 容器里的 node 用户是 uid 1000
docker run -v /opt/excalidraw-data:/data …
```

忘了 `chown` 的后果：容器起来就退出，日志是 `unable to open database file`。新版服务端会先自检并直接告诉你：

```
[sync] data dir is not writable: /data (running as uid 1000)
[sync] if you bind-mount a host directory, give it to the container user:
[sync]   sudo chown -R 1000:1000 /data
```

---

## 11. 上线安全清单

- [ ] `SYNC_MASTER_KEY` 已设，且单独备份在密码库（不在 .env 的 git 里）
- [ ] 反代有有效证书，`SYNC_COOKIE_SECURE=1`，`SYNC_PUBLIC_APP_URL` 是 https 地址
- [ ] `SYNC_TRUST_PROXY=1`（否则审计 IP 与限流都不准）
- [ ] 管理员账号已建，`SYNC_ADMIN_PASSWORD` 从 .env 删掉
- [ ] 按需关闭自助注册：`SYNC_ALLOW_REGISTRATION=false`（管理台可热切换）
- [ ] 确认账号只能靠邀请码开通：在管理台生成一条邀请码并测一次注册，用完即吊销或设成一次性
- [ ] 容器只绑 `127.0.0.1`，公网只暴露 nginx 的 443
- [ ] 备份 cron 跑通，并**实际演练过一次恢复**
- [ ] `curl /api/health` 返回 `atRest:true, web:true`
