import { describe, expect, it, vi } from "bun:test";

import { createRouteStatusService } from "./route-status.service.ts";

const baseUrl = "http://127.0.0.1";

describe("route status service", () => {
  it("refreshes endpoint probes outside the request path", async () => {
    const routeStatus = createRouteStatusService({ baseUrl, request: createRequest() });
    routeStatus.refresh();

    expect(routeStatus.getRouteGroups()).toEqual([]);
    expect(routeStatus.getHealth()).toBeNull();

    const groups = await waitForRouteGroups(routeStatus);
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.every((group) => group.routes.every((route) => route.status))).toBe(true);
    expect(routeStatus.getHealth()).toBe(true);
  });

  it("reports unhealthy when a probe fails", async () => {
    const request = vi.fn(() => Promise.reject(new Error("connection refused")));
    const routeStatus = createRouteStatusService({ baseUrl, request });
    routeStatus.refresh();

    await waitForRouteGroups(routeStatus);
    expect(routeStatus.getHealth()).toBe(false);
  });

  it("coalesces concurrent background refresh requests", async () => {
    const request = createRequest();
    const routeStatus = createRouteStatusService({ baseUrl, request });

    routeStatus.refresh();
    routeStatus.refresh();

    const groups = await waitForRouteGroups(routeStatus);
    const routeCount = groups.reduce((total, group) => total + group.routes.length, 0);
    expect(request).toHaveBeenCalledTimes(routeCount);
  });

  it("uses representative status probes instead of broad expensive routes", async () => {
    const routeStatus = createRouteStatusService({ baseUrl, request: createRequest() });
    routeStatus.refresh();
    const groups = await waitForRouteGroups(routeStatus);
    const urls = groups.flatMap((group) => group.routes.map((route) => route.url));

    expect(urls).toContain("/api/rankings/filter/raw?federation=ipf&per_page=10");
    expect(urls).toContain("/api/rankings/filter/raw/men?federation=ipf&per_page=10");
    expect(urls).toContain("/api/records/raw/ipf-classes/men?age_class=40-44");
    expect(urls).not.toContain("/api/rankings/filter/raw");
    expect(urls).not.toContain("/api/rankings/filter/raw/men");
    expect(urls).not.toContain("/api/records?age_class=40-44");
  });

  it("caps cached response bodies", async () => {
    const request = createRequest("x".repeat(10_000));
    const routeStatus = createRouteStatusService({ baseUrl, request });
    routeStatus.refresh();
    const groups = await waitForRouteGroups(routeStatus);
    const body = groups[0]?.routes[0]?.body;

    expect(body).toContain("[truncated]");
    expect(body?.length).toBeLessThan(2_100);
  });
});

function createRequest(body = JSON.stringify({ ok: true })) {
  return vi.fn(() =>
    Promise.resolve(new Response(body, { headers: { "Content-Type": "application/json" } })),
  );
}

async function waitForRouteGroups(routeStatus: ReturnType<typeof createRouteStatusService>) {
  for (let i = 0; i < 100; i += 1) {
    const groups = routeStatus.getRouteGroups();
    if (groups.length > 0) return groups;
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for route status refresh");
}
