export interface RouteStatus {
  status: boolean;
  method: string;
  url: string;
  date: string;
  durationMs: number;
  body: string | null;
}

export interface RouteGroup {
  name: string;
  routes: RouteStatus[];
}

interface RouteDefinition {
  group: string;
  path: string;
}

interface RouteStatusCacheEntry {
  routeGroups: RouteGroup[];
  expiresAt: number;
  healthy: boolean;
}

// Per-route timeout for background probes. Keep this bounded, but /status
// never awaits these probes on the browser request path.
const FETCH_TIMEOUT_MS = 10_000;

// Cache TTL for the route status payload. The /status HTML page only renders
// the last cached snapshot and refreshes it in the background.
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_STATUS_BODY_LENGTH = 2_048;

// Ordered list of every API endpoint we surface on /status. Grouped so the
// HTML page can render sticky headers per tag. Variations of the same
// route are included to exercise different query/path branches. Keep probes
// representative and cheap; exhaustive branch coverage belongs in tests, not
// in a page render health sweep.
const ROUTE_DEFINITIONS: RouteDefinition[] = [
  { group: "Rankings", path: "/api/rankings" },
  { group: "Rankings", path: "/api/rankings/1" },
  { group: "Rankings", path: "/api/rankings?current_page=1&per_page=100" },
  { group: "Rankings", path: "/api/rankings?units=kg" },
  { group: "Rankings", path: "/api/rankings/filter/raw?federation=ipf&per_page=10" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men?federation=ipf&per_page=10" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men/100" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men/100/2024" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men/100/2024/full-power" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men/100/2024/full-power/by-dots" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men/100/2024/full-power/by-wilks" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men/100/2024/full-power/by-total" },
  { group: "Rankings", path: "/api/rankings/filter/raw/men?age_class=40-44" },

  { group: "Federations", path: "/api/federations" },
  { group: "Federations", path: "/api/federations?current_page=1&per_page=100" },
  { group: "Federations", path: "/api/federations/ipf" },
  { group: "Federations", path: "/api/federations/ipf?year=2024" },
  { group: "Federations", path: "/api/federations/ipf/stats" },

  { group: "Meets", path: "/api/meets" },
  { group: "Meets", path: "/api/meets?federation=usapl" },
  { group: "Meets", path: "/api/meets?from=2024-01-01&to=2024-12-31" },
  { group: "Meets", path: "/api/meets?country=USA" },
  { group: "Meets", path: "/api/meets?search=nationals" },
  { group: "Meets", path: "/api/meets?per_page=10&current_page=1" },

  { group: "Records", path: "/api/records" },
  { group: "Records", path: "/api/records/raw" },
  { group: "Records", path: "/api/records/raw/men" },
  { group: "Records", path: "/api/records/raw/100" },
  { group: "Records", path: "/api/records/raw/ipf-classes/men" },
  { group: "Records", path: "/api/records/raw/ipf-classes/men?age_class=40-44" },

  { group: "Users", path: "/api/users" },
  { group: "Users", path: "/api/users?search=haack" },
  { group: "Users", path: "/api/users/johnhaack" },
  { group: "Users", path: "/api/users/johnhaack?include_attempts=true&units=kg" },
  { group: "Users", path: "/api/users/johnhaack/progression" },
  { group: "Users", path: "/api/users/johnhaack/personal-bests" },
  { group: "Users", path: "/api/users/johnhaack/rank" },
  { group: "Users", path: "/api/users/compare?a=johnhaack&b=kristyhawkins" },

  { group: "Public", path: "/api/status" },
  { group: "Public", path: "/api/health-check" },
];

const GROUP_ORDER: ReadonlyArray<string> = [
  "Rankings",
  "Federations",
  "Meets",
  "Records",
  "Users",
  "Public",
];

interface RouteStatusOptions {
  readonly baseUrl: string;
  readonly request?: (url: string, init: RequestInit) => Promise<Response>;
}

export function createRouteStatusService({ baseUrl, request = fetch }: RouteStatusOptions) {
  let cache: RouteStatusCacheEntry | null = null;
  let pending: Promise<void> | null = null;

  async function probeRoute(path: string): Promise<RouteStatus> {
    const startedAt = Date.now();
    try {
      const response = await request(`${baseUrl}${path}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const body = await readBodyPreview(response);
      return {
        status: response.ok,
        method: "GET",
        url: path,
        date: response.headers.get("date") ?? new Date().toUTCString(),
        durationMs: Date.now() - startedAt,
        body,
      };
    } catch {
      return {
        status: false,
        method: "GET",
        url: path,
        date: new Date().toUTCString(),
        durationMs: Date.now() - startedAt,
        body: null,
      };
    }
  }

  // Sequential, so a sweep never competes with visitors for the single server process.
  async function probeRoutes(): Promise<RouteGroup[]> {
    const groups = GROUP_ORDER.map((name): RouteGroup => ({ name, routes: [] }));
    for (const { group, path } of ROUTE_DEFINITIONS) {
      const status = await probeRoute(path);
      groups.find(({ name }) => name === group)?.routes.push(status);
    }
    return groups.filter(({ routes }) => routes.length > 0);
  }

  // Starts a background sweep unless one is running or the last one is still fresh.
  function refresh(): void {
    if (pending != null || (cache != null && cache.expiresAt > Date.now())) return;

    pending = probeRoutes()
      .then((routeGroups) => {
        cache = {
          routeGroups,
          expiresAt: Date.now() + CACHE_TTL_MS,
          healthy: routeGroups.every((group) => group.routes.every((route) => route.status)),
        };
      })
      .finally(() => {
        pending = null;
      });
  }

  // Reads never wait for probes, so /status and the nav dot cannot block on slow endpoints.
  function getRouteGroups(): RouteGroup[] {
    return cache?.routeGroups ?? [];
  }

  // Null until the first sweep completes.
  function getHealth(): boolean | null {
    return cache?.healthy ?? null;
  }

  return { refresh, getRouteGroups, getHealth };
}

async function readBodyPreview(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (reader == null) return null;

  const decoder = new TextDecoder();
  let body = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return formatBody(body + decoder.decode());
    body += decoder.decode(value, { stream: true });
    if (body.length > MAX_STATUS_BODY_LENGTH * 4) {
      await reader.cancel().catch(() => undefined);
      return `${body.slice(0, MAX_STATUS_BODY_LENGTH)}\n... [truncated]`;
    }
  }
}

function formatBody(body: string): string | null {
  if (body.length === 0) return null;
  let formatted: string;
  try {
    formatted = JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    formatted = body;
  }
  if (formatted.length <= MAX_STATUS_BODY_LENGTH) return formatted;
  return `${formatted.slice(0, MAX_STATUS_BODY_LENGTH)}\n... [truncated]`;
}
