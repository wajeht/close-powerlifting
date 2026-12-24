# syntax=docker/dockerfile:1.29@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS bun
WORKDIR /app

# Build directly from OpenPowerlifting. No release assets or Git credentials.
FROM bun AS database
COPY scripts/build-database.ts ./scripts/
COPY src/data/csv-normalization.ts src/data/database-builder.ts src/data/database-files.ts \
     src/data/leaderboard-definitions.ts src/data/materialized-tables.ts src/data/weight-class.ts \
     src/data/zip.ts ./src/data/
COPY src/utils/logger.ts ./src/utils/
RUN bun scripts/build-database.ts

FROM bun AS dependencies
COPY package.json bun.lock bunfig.toml ./
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile

# Local development only. compose.yaml targets this stage and mounts the source over /app.
FROM dependencies AS dev
EXPOSE 80
HEALTHCHECK CMD ["bun", "-e", "process.exit((await fetch(`http://127.0.0.1:${Bun.env.APP_PORT || 80}/healthz`)).ok ? 0 : 1)"]
CMD ["bun", "run", "dev"]

FROM dependencies AS build
COPY tsconfig.json ./
COPY scripts/build-css.ts ./scripts/
COPY src ./src
COPY public ./public
RUN bun run build

# The executable includes the Bun runtime, so the final image does not need the bun binary.
FROM debian:13-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS runtime
WORKDIR /app
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*
ENV APP_ENV=production NODE_ENV=production DATABASE_FILE=/app/data/close-powerlifting.sqlite
COPY --from=build /app/dist/server ./dist/server
COPY --from=build /app/public ./public
COPY --from=database /app/src/data/snapshot/close-powerlifting.sqlite ./data/close-powerlifting.sqlite
USER 1000:1000
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://localhost:80/healthz || exit 1
CMD ["./dist/server"]
