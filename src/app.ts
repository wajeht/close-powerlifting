import { serveStatic } from "@hono/bun";
import { swaggerUI } from "@hono/swagger-ui";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { etag, RETAINED_304_HEADERS } from "hono/etag";
import { prettyJSON } from "hono/pretty-json";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { trimTrailingSlash } from "hono/trailing-slash";

import { version } from "./config.ts";
import type { AppContext } from "./context.ts";
import { layoutRenderer } from "./routes/_layouts/renderer.tsx";
import { createRoutes } from "./routes/index.ts";
import {
  appLocalState,
  errorHandler,
  notFoundHandler,
  rateLimiter,
  requestLogger,
} from "./routes/middleware.ts";

const STATIC_CACHE_CONTROL = "public, max-age=2592000, immutable"; // 30 days
const EXPOSED_RESPONSE_HEADERS = [
  "ETag",
  "RateLimit-Limit",
  "RateLimit-Remaining",
  "RateLimit-Reset",
  "X-Request-Id",
];

export function createApp(context: AppContext) {
  const app = new OpenAPIHono();

  // Normalize `/foo/` -> `/foo` before anything else looks at the path.
  app.use(trimTrailingSlash());

  app.use("*", requestId());
  app.use("*", requestLogger(context.logger));
  // Anonymous public reads must also work from apps hosted on other origins.
  app.use(
    "*",
    cors({
      origin: "*",
      credentials: false,
      allowMethods: ["GET", "HEAD", "OPTIONS"],
      exposeHeaders: EXPOSED_RESPONSE_HEADERS,
    }),
  );
  // Static assets — 30d browser cache. Container images rebuild from scratch
  // every deploy so cache-busting comes from new image revisions, not query
  // string fingerprints. Mounted BEFORE compress/etag/prettyJSON so binary
  // files (images, fonts) skip body-buffering middlewares.
  const onStaticFound = (_path: string, c: Context) =>
    c.header("Cache-Control", STATIC_CACHE_CONTROL);
  app.use(
    "/css/*",
    serveStatic({
      root: "./public",
      precompressed: context.config.APP_ENV === "production",
      onFound(path, c) {
        onStaticFound(path, c);
        c.header("Vary", "Accept-Encoding");
      },
    }),
  );
  app.use("/js/*", serveStatic({ root: "./public", onFound: onStaticFound }));
  app.use("/img/*", serveStatic({ root: "./public", onFound: onStaticFound }));
  app.use("/fonts/*", serveStatic({ root: "./public", onFound: onStaticFound }));
  app.use("/robots.txt", serveStatic({ path: "./public/robots.txt" }));

  app.use("*", compress());
  // Conditional responses still need CORS and the headers browser clients use.
  app.use(
    "*",
    etag({
      retainedHeaders: [
        ...RETAINED_304_HEADERS,
        "Access-Control-Allow-Origin",
        "Access-Control-Expose-Headers",
        ...EXPOSED_RESPONSE_HEADERS,
      ],
    }),
  );
  app.use("*", prettyJSON());
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://static.cloudflareinsights.com",
          "https://cdn.jsdelivr.net",
          "https://umami.jaw.dev",
        ],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'", "https://cloudflareinsights.com", "https://umami.jaw.dev"],
        fontSrc: ["'self'", "data:", "https://cdn.jsdelivr.net"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    }),
  );

  app.use("*", appLocalState(context));
  app.use("*", layoutRenderer);
  app.use("*", rateLimiter(context));

  app.route("/", createRoutes(context));

  let openApiBody: string | undefined;
  app.get("/docs/api.json", (c) => {
    openApiBody ??= JSON.stringify(
      app.getOpenAPI31Document({
        openapi: "3.1.0",
        info: {
          title: "close-powerlifting API",
          version,
          description: "An intuitive REST API for the OpenPowerlifting dataset.",
        },
        servers: [{ url: "/" }],
      }),
    );
    return c.body(openApiBody, 200, { "Content-Type": "application/json" });
  });
  app.get("/docs/api", swaggerUI({ url: "/docs/api.json" }));

  app.notFound(notFoundHandler);
  app.onError(errorHandler(context));

  return app;
}
