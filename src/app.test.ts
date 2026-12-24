import { gunzipSync } from "zlib";

import { Hono, type Context } from "hono";
import { compress } from "hono/compress";
import { beforeEach, describe, expect, it, vi } from "bun:test";

import { createApp } from "./app.ts";
import { createSnapshotResponseCache } from "./routes/api/snapshot-response-cache.ts";
import { createTestContext } from "./tests/fixtures.ts";

let app: ReturnType<typeof createApp>;
let context: ReturnType<typeof createTestContext>;

beforeEach(() => {
  context = createTestContext({
    APP_ENV: "production",
    APP_DOMAIN: "closepowerlifting.com",
  });
  app = createApp(context);
});

describe("link previews", () => {
  it("should point to absolute URLs on the public domain", async () => {
    const html = await (await app.request("/")).text();

    for (const name of ["og", "twitter"]) {
      expect(html).toContain(
        `<meta property="${name}:url" content="https://closepowerlifting.com"/>`,
      );
      expect(html).toContain(
        `<meta property="${name}:image" content="https://closepowerlifting.com/img/og.png"/>`,
      );
    }
  });
});

describe("public browser access in production", () => {
  it.each([
    "https://client.example",
    "http://localhost:5173",
    "https://closepowerlifting.com",
    "null",
  ])("should allow an anonymous API request from %s", async (origin) => {
    const response = await app.request("/api/rankings?per_page=1&units=kg", {
      headers: { Origin: origin },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
    const body = await response.json();
    expect(body.status).toBe("success");
    expect(body.data).toHaveLength(1);
  });

  it("should keep server-to-server requests working without an Origin header", async () => {
    const response = await app.request("/api/status");

    expect(response.status).toBe(200);
    expect((await response.json()).status).toBe("success");
  });

  it("should reuse snapshot responses while keeping per-request headers", async () => {
    const getRankings = vi.spyOn(context.rankings, "getRankings");
    const path = "/api/rankings?per_page=1";
    const [first, repeated] = await Promise.all([
      app.request(path),
      app.request(path, { headers: { Origin: "https://client.example" } }),
    ]);
    const body = await first.text();
    expect(await repeated.text()).toBe(body);
    expect(repeated.headers.get("ETag")).toBe(first.headers.get("ETag"));
    expect(repeated.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(repeated.headers.get("X-Request-Id")).not.toBe(first.headers.get("X-Request-Id"));
    expect(repeated.headers.get("RateLimit-Remaining")).toBe("98");
    expect(getRankings).toHaveBeenCalledTimes(1);

    const warmed = await app.request(path);
    expect(await warmed.text()).toBe(body);
    expect(getRankings).toHaveBeenCalledTimes(1);
  });

  it("should reuse a large gzip response and respect weighted encoding preferences", async () => {
    const fixture = new Hono();
    const json = { data: "x".repeat(1024 * 1024) };
    const handler = vi.fn((c: Context) => c.json(json));
    fixture.use(compress());
    fixture.use("/api/*", createSnapshotResponseCache());
    fixture.get("/api/example", handler);

    const identity = await fixture.request("/api/example");
    const body = await identity.text();
    const gzipResponse = await fixture.request("/api/example", {
      headers: { "Accept-Encoding": "gzip, deflate" },
    });
    expect(gzipResponse.headers.get("Content-Encoding")).toBe("gzip");
    expect(gzipResponse.headers.get("Vary")).toBe("Accept-Encoding");
    expect(gzipResponse.headers.get("ETag")).toBe(`W/${identity.headers.get("ETag")}`);
    expect(gunzipSync(Buffer.from(await gzipResponse.arrayBuffer())).toString()).toBe(body);

    const deflateResponse = await fixture.request("/api/example", {
      headers: { "Accept-Encoding": "gzip;q=0, deflate" },
    });
    expect(deflateResponse.headers.get("Content-Encoding")).toBe("deflate");
    await deflateResponse.arrayBuffer();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("should allow cross-origin HEAD requests", async () => {
    const response = await app.request("/api/status", {
      method: "HEAD",
      headers: { Origin: "https://client.example" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.text()).toBe("");
  });

  it("should allow read-only preflights with requested headers", async () => {
    const response = await app.request("/api/rankings", {
      method: "OPTIONS",
      headers: {
        Origin: "https://client.example",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "if-none-match, x-request-id",
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
    expect(response.headers.get("Access-Control-Allow-Methods")?.split(",")).toEqual([
      "GET",
      "HEAD",
      "OPTIONS",
    ]);
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("if-none-match,x-request-id");
    expect(await response.text()).toBe("");
  });

  it("should expose cache, rate-limit, and request ID headers to browser clients", async () => {
    const response = await app.request("/api/status", {
      headers: { Origin: "https://client.example" },
    });

    const exposedHeaders = response.headers.get("Access-Control-Expose-Headers")?.split(",");
    for (const name of [
      "ETag",
      "RateLimit-Limit",
      "RateLimit-Remaining",
      "RateLimit-Reset",
      "X-Request-Id",
    ]) {
      expect(exposedHeaders).toContain(name);
      expect(response.headers.get(name)).not.toBeNull();
    }
  });

  it("should preserve browser access and exposed headers on conditional responses", async () => {
    const initial = await app.request("/api/status", {
      headers: { Origin: "https://client.example" },
    });
    const entityTag = initial.headers.get("ETag");
    if (entityTag == null) throw new Error("Expected an ETag on the initial response");
    const response = await app.request("/api/status", {
      headers: { Origin: "https://client.example", "If-None-Match": entityTag },
    });

    expect(response.status).toBe(304);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
    expect(response.headers.get("Access-Control-Expose-Headers")).toBe(
      initial.headers.get("Access-Control-Expose-Headers"),
    );
    expect(response.headers.get("ETag")).toBe(entityTag);
    expect(response.headers.get("RateLimit-Remaining")).toBe("98");
    expect(response.headers.get("X-Request-Id")).not.toBeNull();
    expect(await response.text()).toBe("");
  });

  it.each([
    { path: "/api/rankings?tested=yes", status: 400 },
    { path: "/api/does-not-exist", status: 404 },
  ])("should let browsers read $status errors", async ({ path, status }) => {
    const response = await app.request(path, { headers: { Origin: "https://client.example" } });

    expect(response.status).toBe(status);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
  });

  it("should let browsers read readiness errors", async () => {
    context.close();
    const response = await app.request("/api/health-check", {
      headers: { Origin: "https://client.example" },
    });

    expect(response.status).toBe(503);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("should preserve rate limiting and let browsers read its response", async () => {
    const options = {
      headers: { Origin: "https://client.example", "X-Forwarded-For": "198.51.100.11" },
    };
    for (let count = 0; count < 100; count++) {
      expect((await app.request("/api/status", options)).status).toBe(200);
    }
    const response = await app.request("/api/status", options);

    expect(response.status).toBe(429);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("RateLimit-Remaining")).toBe("0");
    expect((await response.json()).status).toBe("fail");
  });
});
