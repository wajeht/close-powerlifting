# Getting Started

## Prerequisites

- [Bun](https://bun.com) 1.5.0 (see `.bun-version`)
- Enough free space for the OpenPowerlifting CSV and SQLite database
- Docker (optional, for containerised development)

## Setup

Clone the repository:

```bash
git clone https://github.com/wajeht/close-powerlifting.git
cd close-powerlifting
```

Copy environment variables:

```bash
cp .env.example .env
```

Install dependencies:

```bash
bun install
bun run prepare
```

`prepare` points Git at `.githooks`, which formats and lints staged files. Install scripts are turned off, so run it once per clone.

Build the local SQLite snapshot before starting the server.

```bash
bun run database:build
```

The builder downloads the upstream CSV and writes `src/data/snapshot/close-powerlifting.sqlite`.

## Environment Variables

| Variable        | Description                                                  | Default                                       |
| --------------- | ------------------------------------------------------------ | --------------------------------------------- |
| `APP_PORT`      | Server port                                                  | `80`                                          |
| `APP_ENV`       | Environment: `development`, `production`, `testing`, `local` | `development`                                 |
| `APP_DOMAIN`    | Public domain, with or without `https://`                    | `localhost`                                   |
| `DATABASE_FILE` | SQLite snapshot to serve                                     | `src/data/snapshot/close-powerlifting.sqlite` |

That's the whole list. There is no auth, no email service, and no runtime ingest — every endpoint serves anonymous reads from the prebuilt SQLite snapshot.

## Development

Run the dev server with Tailwind watch:

```bash
bun run dev
```

Run only the API server (skip the Tailwind rebuild loop):

```bash
bun run dev:api
```

Or with Docker:

```bash
docker compose -f docker-compose.dev.yml up
```

Access the app at <http://localhost:80>.

The server opens the SQLite snapshot before it starts listening, and exits if the snapshot is missing. This is fast because the CSV parsing and index building happen before release, not during app startup.

## Snapshot

Each Docker build creates a fresh SQLite snapshot from OpenPowerlifting. Forgejo checks the build on Saturdays at 12:00 UTC. A push to main stores the image in the private registry. Deployments are paused.

Run `make snapshot-build` to refresh local data after a schema change. The database stays out of Git.

## Testing

Run all tests:

```bash
bun test
```

Watch mode:

```bash
bun run test:watch
```

Single test file:

```bash
bun test src/path/to/file.test.ts
```

Coverage:

```bash
bun run test:coverage
```

Tests use a tiny SQLite fixture (7 lifters, 9 entries, 3 meets, 3 federations) built by `src/tests/fixtures.ts` — no snapshot files needed.

## Code Quality

`bun run check` runs type checks, lint, the format check and tests, the same as CI:

```bash
bun run check       # everything
bun run typecheck   # bun check
bun run lint        # bun lint
bun run lint:fix    # bun lint --fix
bun run format      # bun fmt
```

## Build

Build for production (compiles the server into the executable `dist/server` and minifies Tailwind):

```bash
bun run build
```

Start the production server:

```bash
bun run start
```

The server is compiled ahead of time with [`bun compile`](https://bun.com/docs/compiler/aot), which Bun still marks as experimental. The build stops on type errors. The executable runs without Bun and only on the platform it was built on. It reads `public` and the SQLite snapshot from disk, so start it from the project root.

## Troubleshooting

- **Port 80 permission denied**: change `APP_PORT` in `.env` to a higher port (e.g. 3000), or run with `sudo`.
- **Bun version mismatch**: install the version in `.bun-version`.
- **Boot fails with "SQLite snapshot not found"**: run `make snapshot-build`.
- **`/healthz` returns 503**: the SQLite snapshot cannot be read. Check the logs for `snapshot query failed`.
