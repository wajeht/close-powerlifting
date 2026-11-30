import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

import type { Context, MiddlewareHandler, Next } from "hono";
import { parseAccept } from "hono/utils/accept";

import type { DatabaseState, DataStoreType } from "../../data/database";

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 6 * 1024 * 1024;
const MAX_RESPONSES = 128;
const MAX_URL_LENGTH = 2048;
const MIN_GZIP_CACHE_BYTES = 1024 * 1024;
const REGEX_NO_TRANSFORM = /(?:^|,)\s*no-transform\s*(?:,|$)/i;
const compressGzip = promisify(gzip);

interface CachedResponse {
  body: ArrayBuffer;
  contentType: string;
  cacheControl: string | null;
  etag: string;
  gzipBody?: Promise<Uint8Array<ArrayBuffer> | null>;
}

async function cacheGzipBody(body: ArrayBuffer): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const compressed = await compressGzip(new Uint8Array(body));
    return compressed.byteLength < body.byteLength ? new Uint8Array(compressed) : null;
  } catch {
    return null;
  }
}

export function createSnapshotResponseCache(store: DataStoreType): MiddlewareHandler {
  const responses = new Map<string, CachedResponse>();
  const inFlight = new Map<string, Promise<void>>();
  let snapshot: DatabaseState | null = null;
  let cachedBytes = 0;

  async function cacheResponse(state: DatabaseState, key: string, c: Context, next: Next) {
    await next();
    const { headers, status } = c.res;
    const contentType = headers.get("Content-Type");
    const cacheControl = headers.get("Cache-Control");
    if (
      status !== 200 ||
      !contentType?.startsWith("application/json") ||
      headers.has("Set-Cookie") ||
      headers.has("Vary") ||
      headers.has("Content-Encoding") ||
      (cacheControl != null && /\b(?:private|no-store|no-cache)\b/i.test(cacheControl))
    )
      return;

    const body = await c.res.clone().arrayBuffer();
    if (body.byteLength > MAX_RESPONSE_BYTES || store.tryGet() !== state) return;

    const etag =
      headers.get("ETag") ?? `"${createHash("sha1").update(new Uint8Array(body)).digest("hex")}"`;
    c.header("ETag", etag);
    if (responses.has(key)) return;

    while (responses.size >= MAX_RESPONSES || cachedBytes + body.byteLength > MAX_BYTES) {
      const oldest = responses.entries().next().value;
      if (oldest == null) break;
      const [oldestKey, oldestResponse] = oldest;
      responses.delete(oldestKey);
      cachedBytes -= oldestResponse.body.byteLength;
    }
    responses.set(key, { body, contentType, cacheControl, etag });
    cachedBytes += body.byteLength;
  }

  return async (c, next) => {
    const state = store.tryGet();
    if (snapshot !== state) {
      responses.clear();
      inFlight.clear();
      cachedBytes = 0;
      snapshot = state;
    }

    if (
      state == null ||
      c.req.method !== "GET" ||
      c.req.path === "/api/health-check" ||
      c.req.query("pretty") != null ||
      c.req.header("Authorization") != null ||
      c.req.header("Cookie") != null ||
      c.req.url.length > MAX_URL_LENGTH
    )
      return next();

    // The response includes the full URL. Rate limiting and CORS wrap this cache.
    const key = c.req.url;
    const pending = inFlight.get(key);
    if (pending != null) {
      await pending.catch(() => undefined);
      if (store.tryGet() !== state) return next();
    }
    const cached = responses.get(key);
    if (cached != null) {
      responses.delete(key);
      responses.set(key, cached);
      if (cached.cacheControl != null) c.header("Cache-Control", cached.cacheControl);
      // Hono handles weighted encodings. Cache large gzip bodies when gzip has full weight.
      if (
        cached.body.byteLength >= MIN_GZIP_CACHE_BYTES &&
        parseAccept(c.req.header("Accept-Encoding") ?? "").find(
          (encoding) => encoding.type.toLowerCase() === "gzip",
        )?.q === 1 &&
        !REGEX_NO_TRANSFORM.test(cached.cacheControl ?? "")
      ) {
        cached.gzipBody ??= cacheGzipBody(cached.body);
        const gzipBody = await cached.gzipBody;
        if (store.tryGet() !== state) return next();
        if (gzipBody != null) {
          return c.body(gzipBody, 200, {
            "Content-Type": cached.contentType,
            "Content-Encoding": "gzip",
            ETag: cached.etag.startsWith("W/") ? cached.etag : `W/${cached.etag}`,
            Vary: "Accept-Encoding",
          });
        }
      }
      return c.body(cached.body, 200, { "Content-Type": cached.contentType, ETag: cached.etag });
    }

    if (inFlight.size >= MAX_RESPONSES) return next();
    const response = cacheResponse(state, key, c, next);
    inFlight.set(key, response);
    try {
      await response;
    } finally {
      if (inFlight.get(key) === response) inFlight.delete(key);
    }
  };
}
