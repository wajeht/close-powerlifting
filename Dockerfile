# syntax=docker/dockerfile:1.29@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS dependencies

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

# Build directly from OpenPowerlifting. No release assets or Git credentials.
COPY scripts/build-database.ts ./scripts/
COPY src/data/csv-normalization.ts src/data/database-builder.ts src/data/database-files.ts \
     src/data/leaderboard-definitions.ts src/data/materialized-tables.ts src/data/weight-class.ts ./src/data/
COPY src/utils/logger.ts ./src/utils/
RUN npm run database:build

FROM dependencies AS build

COPY tsconfig*.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

RUN npm run build:prod && \
    find dist -name "*.map" -delete

FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime-base

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app

FROM runtime-base AS runtime

COPY --link --chown=1000:1000 package.json package-lock.json .npmrc ./
COPY --link --chown=1000:1000 --from=production-dependencies /usr/src/app/node_modules ./node_modules
COPY --link --chown=1000:1000 --from=build /usr/src/app/dist ./dist
COPY --link --chown=1000:1000 --from=build /usr/src/app/public ./public
COPY --chown=1000:1000 --from=snapshot-tools /usr/src/app/src/data/snapshot/close-powerlifting.sqlite ./dist/src/data/snapshot/close-powerlifting.sqlite

USER node
RUN node --no-warnings -e "require('better-sqlite3')('dist/src/data/snapshot/close-powerlifting.sqlite', {readonly: true}).close()"

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://localhost:80/healthz || exit 1

ENV APP_ENV=production

CMD ["node", "--no-warnings", "dist/src/server.js"]
