# One image = the whole product (前后端一体):
#   /        -> the Excalidraw web app (prebuilt static files)
#   /api/*   -> the account-sync API
#   /admin   -> the admin console (prebuilt Vue SPA)
#
# No nginx inside, no second container, no TLS termination here: put your own
# reverse proxy in front and point everything at this one port:
#
#   nginx:  location / { proxy_pass http://127.0.0.1:3002; }
#
# ⚠ Build from the REPOSITORY ROOT (the web app lives outside sync-server/):
#
#   docker build -f sync-server/Dockerfile -t excalidraw:local .
#
# All behaviour comes from `SYNC_*` environment variables at RUN time (see
# .env.example / README §2). No secret is baked into the image.
# Set SYNC_WEB_DIR="" to turn this into a backend-only image (front-end served
# elsewhere, e.g. a CDN).

# 用默认的 Dockerfile 前端即可：本文件只用 `--mount=type=cache`（BuildKit 内置支持），
# 没有 heredoc / 新的语法特性。刻意**不写 `# syntax=docker/dockerfile:1.7`** —— 那会让
# 构建先去 Docker Hub 拉 `docker/dockerfile` 前端镜像；在没有 Hub 出口的机器（常见于
# 国内机房）会直接失败：`failed to fetch anonymous token: … connect: connection refused`。
# 若你的环境只能走内网镜像站，先 `docker pull` 好基础镜像并 tag 成本名即可：
#   docker pull <mirror>/library/node:22-alpine && docker tag … node:22-alpine
#   docker pull <mirror>/library/node:24-bookworm-slim && docker tag … node:24-bookworm-slim

ARG NODE_IMAGE=node:22-alpine
ARG BUILD_NODE_IMAGE=node:24-bookworm-slim
ARG NPM_REGISTRY=https://registry.npmjs.org/


# ---------------------------------------------------------------------------
# 1) web app (vite + monorepo packages)
# ---------------------------------------------------------------------------
FROM ${BUILD_NODE_IMAGE} AS web

ARG NPM_REGISTRY

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@11.28.12 --activate

# dependency layer: manifests first so source edits don't refetch node_modules
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ ./packages/
COPY excalidraw-app/package.json ./excalidraw-app/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set registry "${NPM_REGISTRY}" \
 && pnpm install --frozen-lockfile \
    --store-dir /pnpm/store --package-import-method copy \
    --config.fetch-timeout=600000

# build layer
# packages/excalidraw/env.cjs reads BOTH .env files at build time (buildPackage.js
# parses development + production), so neither may be left out of the context.
COPY tsconfig.json .env.development .env.production ./
COPY scripts/ ./scripts/
COPY public/ ./public/
COPY excalidraw-app/ ./excalidraw-app/
RUN pnpm build:packages && pnpm build:app


# ---------------------------------------------------------------------------
# 2) admin console (Vue 3 + Element Plus + ECharts)
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS admin

ARG NPM_REGISTRY

WORKDIR /admin

COPY sync-server/admin/package.json sync-server/admin/package-lock.json ./

RUN --mount=type=cache,target=/root/.npm \
    npm config set registry "${NPM_REGISTRY}" \
 && npm ci --no-audit --no-fund

COPY sync-server/admin/ ./

RUN npm run build


# ---------------------------------------------------------------------------
# 3) runtime (single node process, no node_modules needed)
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE}

ARG SYNC_VERSION=dev

LABEL org.opencontainers.image.title="excalidraw-sync" \
      org.opencontainers.image.description="Excalidraw web app + account-sync API + admin console in one image (no nginx inside)" \
      org.opencontainers.image.version="${SYNC_VERSION}" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/excalidraw/excalidraw"

# node:sqlite must be available without flags (Node >= 22.13 in the 22 line).
# Fail the build instead of producing an image that dies on boot.
RUN node -e "import('node:sqlite').then((m) => { \
      if (typeof m.DatabaseSync !== 'function') { throw new Error('DatabaseSync missing'); } \
    }).catch((error) => { console.error('node:sqlite unavailable:', error.message); process.exit(1); })"

WORKDIR /app

# runtime files only — no node_modules, no tests, no data
COPY sync-server/package.json sync-server/README.md ./
COPY sync-server/src/ ./src/
COPY --from=admin /admin/dist ./admin/dist
COPY --from=web /repo/excalidraw-app/build ./web

ENV NODE_ENV=production \
    TZ=UTC \
    SYNC_PORT=3002 \
    SYNC_HOST=0.0.0.0 \
    SYNC_DATA_DIR=/data \
    SYNC_WEB_DIR=/app/web

RUN mkdir -p /data && chown -R node:node /data /app

USER node

VOLUME ["/data"]
EXPOSE 3002
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.SYNC_PORT||3002)+'/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.mjs"]
