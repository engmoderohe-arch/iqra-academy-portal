# syntax=docker/dockerfile:1
# ─────────────────────────────────────────────────────────────────────────────
# IQRA Academy portal — production image
#
# Build context is the `app/` directory (the parent of this file):
#   docker build -f docker/Dockerfile -t iqra-academy-portal:1.0.0 ..
#   # or simply:  docker compose -f docker/docker-compose.yml up -d --build
#
# Notes:
#   * Zero native dependencies — SQLite is Node's built-in `node:sqlite`.
#   * The database and secrets are NOT baked in; `data/` is mounted as a volume.
#   * BuildKit honours an ignore file named `Dockerfile.dockerignore` next to
#     this Dockerfile, or `.dockerignore` in the build-context root (`app/`).
#     This repo ships the rules at `docker/.dockerignore`; activate them with:
#         cp docker/.dockerignore docker/Dockerfile.dockerignore
# ─────────────────────────────────────────────────────────────────────────────

# ── Stage 1: dependencies including the certificate renderer ─────────────────
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev && npm cache clean --force

# ── Stage 2: runtime ────────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    PLAYWRIGHT_BROWSERS_PATH=/opt/iqra-browsers
WORKDIR /app

# Application code and Chromium for local certificate issuance.
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
RUN ./node_modules/.bin/playwright install --with-deps chromium && chmod -R a+rX /opt/iqra-browsers
COPY server ./server
COPY public ./public
COPY scripts ./scripts

# Writable data dir (DB + uploads) owned by the non-root runtime user
RUN mkdir -p /app/data && chown -R node:node /app

USER node
EXPOSE 3000

# Liveness/readiness probe against the public version endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/version').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
