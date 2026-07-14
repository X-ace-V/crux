# Dockerfile — Crux Cloud Agent
# The user's self-hosted second device: the same local backend that runs
# inside the Electron desktop app, headless on their Linux VPS, paired to
# their account with a one-time code. Multi-arch (amd64 + arm64 — Oracle
# Always Free ARM works).
#
# Build (from backend/):
#   docker buildx build \
#     --platform linux/amd64,linux/arm64 \
#     --build-arg HOSTED_JWT_PUBLIC_KEY=<base64 RS256 PUBLIC pem> \
#     -t ghcr.io/<org>/crux-cloud:latest --push .
#
# Run (on the user's VPS):
#   docker run -d --name crux-cloud --restart=always \
#     -v crux-data:/data \
#     -e CRUX_PAIR_CODE=XXXX-XXXX-XXXX-XXXX \
#     ghcr.io/<org>/crux-cloud:latest
#
# Code protection: every Crux bundle ships as V8 bytecode (.jsc) compiled in
# the build stage with the SAME Node image the runtime uses — no readable
# Crux source lands in any layer (same posture as the desktop installer).
# Only the RS256 PUBLIC key is baked in; it can verify tokens, never forge.

# 20.19 minor line: Prisma 7 requires Node >= 20.19. Build and runtime stages
# share this tag, so bytecode compile-V8 and runtime-V8 always match.
ARG NODE_VERSION=20.19

# ── Stage 1: build — bundle + bytecode-compile ──────────────────────────────
FROM node:${NODE_VERSION}-bookworm AS build
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY scripts ./scripts
RUN npm ci
COPY . .
ARG HOSTED_JWT_PUBLIC_KEY
ENV HOSTED_JWT_PUBLIC_KEY=${HOSTED_JWT_PUBLIC_KEY}
# console.* stays STRIPPED from this bundle (same as the desktop installer):
# internal logs narrate system structure and are developer-only — they reach
# the analytics dashboard via the forwarder. What a self-hosting user sees in
# `docker logs` is the curated operator log (utils/opsLog.ts): server-health
# lines written via process.stdout, which the strip cannot touch. For a
# verbose debugging image, build with CRUX_BUNDLE_KEEP_LOGS=1.
RUN npm run build:local && node docker/compile-bytecode.cjs

# ── Stage 2: runtime node_modules — ONLY the bundle's externals + loader ────
# (better-sqlite3 / ffprobe-static / sharp / esbuild ship native binaries the
# bundle can't inline — esbuild in particular is externalized in esbuild.local.cjs
# because it spawns its own @esbuild/<arch> binary, and server.jsc require()s it
# at boot for the Remotion local compiler; bytenode loads the .jsc). Versions are
# lifted from the real
# package.json / lockfile so they stay in lockstep without a second manifest.
# sharp is special: it's a phantom/transitive dep (imported by the liveAssist
# annotation pipeline, externalized in esbuild.local.cjs, but NOT listed in
# package.json dependencies) — so its version comes from the lockfile, and npm
# selects the correct @img/sharp-linux-<arch> prebuilt for the build platform.
FROM node:${NODE_VERSION}-bookworm AS deps
WORKDIR /deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json /tmp/full-package.json
COPY package-lock.json /tmp/full-package-lock.json
RUN node -e "\
  const p = require('/tmp/full-package.json'); \
  const lock = require('/tmp/full-package-lock.json'); \
  const keep = ['better-sqlite3', 'ffprobe-static', 'bytenode', 'esbuild']; \
  const deps = Object.fromEntries(keep.map(k => [k, p.dependencies[k]]).filter(([,v]) => v)); \
  const sharpV = lock.packages && lock.packages['node_modules/sharp'] && lock.packages['node_modules/sharp'].version; \
  if (!sharpV) { console.error('sharp not found in lockfile'); process.exit(1); } \
  deps.sharp = sharpV; \
  require('fs').writeFileSync('package.json', JSON.stringify({ name: 'crux-cloud-runtime', private: true, dependencies: deps }, null, 2));" \
  && npm install --omit=dev --no-audit --no-fund

# ── Stage 3: opencode binary for the target arch ─────────────────────────────
FROM debian:bookworm-slim AS opencode
ARG TARGETARCH
ARG OPENCODE_REPO=anomalyco/opencode
ARG OPENCODE_TAG=v1.17.11
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# Linux CLI assets ship as .tar.gz (zip is mac/windows only) with the bare
# `opencode` binary at the archive root.
RUN ARCH=$([ "$TARGETARCH" = "arm64" ] && echo arm64 || echo x64) \
  && curl -fsSL -o /tmp/opencode.tar.gz \
     "https://github.com/${OPENCODE_REPO}/releases/download/${OPENCODE_TAG}/opencode-linux-${ARCH}.tar.gz" \
  && mkdir -p /opt/opencode \
  && tar -xzf /tmp/opencode.tar.gz -C /opt/opencode \
  && chmod +x /opt/opencode/opencode \
  && rm /tmp/opencode.tar.gz

# ── Stage 4: runtime ─────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim
# git + ripgrep: opencode's bread and butter inside project folders.
# python3 + pip + venv: several skills execute Python; the desktop borrows the
# user's system Python, the container ships its own (bookworm → 3.11).
# python-is-python3: skills that invoke plain `python` resolve too.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
    python3 python3-pip python3-venv python-is-python3 \
  && rm -rf /var/lib/apt/lists/*

# Debian blocks direct pip installs into the system environment (PEP 668).
# This container IS the disposable environment — let the agent pip install.
ENV PIP_BREAK_SYSTEM_PACKAGES=1

WORKDIR /app
# PROJECT_ROOT resolution walks up to the nearest package.json — this marker
# anchors /app exactly like backend/ is anchored in dev and in the installer.
RUN echo '{"name":"crux-cloud","private":true}' > package.json

COPY --from=deps /deps/node_modules ./node_modules
COPY --from=build /src/dist-local/server.jsc ./dist-local/server.jsc
COPY --from=build /src/docker/start.cjs ./start.cjs
# Runtime resources the backend resolves via PROJECT_ROOT (same layout as the
# desktop install): agent definitions, bundled skills, the opencode plugin
# (obfuscated bundle), and the google-workspace MCP (bytecode + loader).
COPY --from=build /src/.agents ./.agents
COPY --from=build /src/skills ./skills
COPY --from=build /src/templates ./templates
COPY --from=build /src/custom-plugin/custom-tools.bundle.mjs ./custom-plugin/custom-tools.bundle.mjs
COPY --from=build /src/google-workspace/dist ./google-workspace/dist
COPY --from=opencode /opt/opencode /opt/opencode

ENV NODE_ENV=production \
    CRUX_RUNTIME=local \
    CRUX_DEVICE_KIND=cloud \
    CRUX_HOSTED_URL=https://api.crux.org.in \
    CRUX_DATA_DIR=/data \
    CRUX_OPENCODE_PATH=/opt/opencode/opencode \
    CRUX_BACKEND_PORT=47561

# Everything user-specific lives here: SQLite, models.json (synced keys),
# device identity, project folders the agent creates.
VOLUME /data

# The backend binds 127.0.0.1 only (opencode callbacks) — nothing is, or
# should be, exposed; the container reaches OUT to hosted over SSE. No ports.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:47561/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["node", "start.cjs"]
