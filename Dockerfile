# syntax=docker/dockerfile:1.29@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

ARG RUNTIME_BASE=runtime-snapshot

FROM node:26.15.0-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS dependencies

RUN --mount=type=cache,target=/root/.npm npm install --global npm@11.17.0

WORKDIR /usr/src/app

COPY package.json package-lock.json .npmrc ./

RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM dependencies AS native-dependencies

# ca-certificates are needed for Node fetch TLS; build tools are only for
# building native Node modules.
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates python3 make g++ && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

RUN --mount=type=cache,target=/root/.npm npm rebuild better-sqlite3 --ignore-scripts=false

FROM dependencies AS sqlite-dependencies

# Keep the compiler toolchain out of the snapshot tools and production dependencies.
COPY --link --from=native-dependencies /etc/ssl/certs /etc/ssl/certs
COPY --link --from=native-dependencies /usr/src/app/node_modules/better-sqlite3 ./node_modules/better-sqlite3

FROM sqlite-dependencies AS production-dependencies

RUN --mount=type=cache,target=/root/.npm npm prune --omit=dev --no-audit --no-fund

FROM sqlite-dependencies AS snapshot-tools

# Include the download and fallback builder inputs so app edits reuse the SQLite layer.
COPY scripts/download-snapshot.ts ./scripts/
COPY src/data/csv-normalization.ts src/data/database-builder.ts src/data/database-files.ts \
     src/data/leaderboard-definitions.ts src/data/materialized-tables.ts src/data/weight-class.ts ./src/data/
COPY src/utils/logger.ts ./src/utils/

FROM dependencies AS build

COPY tsconfig*.json ./
COPY --exclude=data/snapshot src ./src
COPY --exclude=css/style.css --exclude=css/style.css.br public ./public
COPY scripts ./scripts

RUN npm run build:prod && \
    find dist -name "*.map" -delete

FROM node:26.15.0-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS runtime-base

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app

FROM runtime-base AS verified-runtime-base

# Cache the native module check independently of compiled application files.
USER node
RUN --network=none \
    --mount=type=bind,from=production-dependencies,source=/usr/src/app/node_modules,target=/usr/src/app/node_modules \
    node --no-warnings -e "require('better-sqlite3')(':memory:').close()"

FROM runtime-base AS runtime-snapshot

ARG SNAPSHOT_REPO=wajeht/close-powerlifting
ARG SNAPSHOT_TAG=snapshot-latest
ARG SNAPSHOT_CACHE_BUST=0
RUN --mount=type=bind,from=snapshot-tools,source=/usr/src/app,target=/tmp/snapshot-tools,rw \
    --mount=type=bind,from=snapshot-tools,source=/etc/ssl/certs,target=/etc/ssl/certs \
    echo "Snapshot cache key: $SNAPSHOT_CACHE_BUST" && \
    mkdir -p dist/src/data/snapshot && \
    ln -s "$PWD/dist/src/data/snapshot" /tmp/snapshot-tools/src/data/snapshot && \
    cd /tmp/snapshot-tools && \
    ./node_modules/.bin/tsx --no-cache scripts/download-snapshot.ts && \
    chown -R node:node /usr/src/app/dist

FROM ${RUNTIME_BASE} AS runtime

# Numeric ownership lets BuildKit merge app layers without extracting SQLite.
COPY --link --chown=1000:1000 package.json package-lock.json .npmrc ./
COPY --link --chown=1000:1000 --from=production-dependencies /usr/src/app/node_modules ./node_modules
COPY --link --chown=1000:1000 --from=build /usr/src/app/dist ./dist
COPY --link --chown=1000:1000 --from=build /usr/src/app/public ./public

USER node

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://localhost:80/healthz || exit 1

ENV APP_ENV=production

CMD ["node", "--no-warnings", "dist/src/server.js"]

FROM runtime AS verify

RUN --network=none node --no-warnings -e "require('better-sqlite3')(':memory:').close()"

FROM runtime AS production
