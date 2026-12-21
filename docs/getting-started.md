# Getting Started

## Prerequisites

- Node.js >= 26.x (use [fnm](https://github.com/Schniz/fnm) or [nvm](https://github.com/nvm-sh/nvm))
- npm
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
npm install
```

Build the local SQLite snapshot before starting the server.

```bash
npm run database:build
```

The builder downloads the upstream CSV and writes `src/data/snapshot/close-powerlifting.sqlite`.

## Environment Variables

| Variable     | Description                                         | Required |
| ------------ | --------------------------------------------------- | -------- |
| `APP_PORT`   | Server port (default: 80)                           | Yes      |
| `APP_ENV`    | Environment: `development`, `production`, `testing` | Yes      |
| `APP_DOMAIN` | Public domain URL                                   | Yes      |

That's the whole list. There is no auth, no email service, and no runtime ingest — every endpoint serves anonymous reads from the prebuilt SQLite snapshot.

## Development

Run the dev server with Tailwind watch:

```bash
npm run dev
```

Run only the API server (skip the Tailwind rebuild loop):

```bash
npm run dev:api
```

Or with Docker:

```bash
docker compose -f docker-compose.dev.yml up
```

Access the app at <http://localhost:80>.

The HTTP server starts immediately but `GET /healthz` returns 503 until the SQLite snapshot is open. This should be fast because the CSV parsing and index building happen before release, not during app startup.

## Snapshot

Each Docker build creates a fresh SQLite snapshot from OpenPowerlifting. Forgejo checks the build on Saturdays at 12:00 UTC. A push to main stores the image in the private registry. Deployments are paused.

Run `make snapshot-build` to refresh local data after a schema change. The database stays out of Git.

## Testing

Run all tests:

```bash
npm test
```

Watch mode:

```bash
npm run test:watch
```

Single test file:

```bash
APP_ENV=testing NODE_ENV=testing NODE_NO_WARNINGS=1 npx vp test src/path/to/test.ts
```

Coverage:

```bash
npm run test:coverage
```

Tests use a tiny SQLite fixture (7 lifters, 9 entries, 3 meets, 3 federations) built by `src/tests/fixtures.ts` — no snapshot files needed.

## Code Quality

`vp check` runs format, lint, and type-check in one shot:

```bash
npm run check       # check only
npm run check:fix   # auto-fix where possible
npm run format      # vp fmt --write .
npm run lint        # vp lint --fix .
```

## Build

Build for production (compiles TypeScript + minifies Tailwind):

```bash
npm run build
```

Start the production server:

```bash
npm run start
```

## Troubleshooting

- **Port 80 permission denied**: change `APP_PORT` in `.env` to a higher port (e.g. 3000), or run with `sudo`.
- **Node version mismatch**: `fnm use 26` or `nvm use 26`.
- **Boot fails with "SQLite snapshot not found"**: run `make snapshot-build`.
- **`/healthz` returns 503**: the SQLite snapshot is not open yet. Check the logs for `database ready`.
