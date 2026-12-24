import { getConnInfo } from "@hono/bun";
import type { Context, ErrorHandler, MiddlewareHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";

import type { AppContext } from "../context.ts";
import type { LoggerType } from "../utils/logger.ts";
import { renderErrorPage } from "./general/ErrorPage.tsx";
import { renderRateLimitPage } from "./general/RateLimitPage.tsx";

const SLOW_REQUEST_MS = 1000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 100;

export interface AppLocalState {
  domain: string;
  currentYear: number;
  env: string;
  routeHealth: boolean | null;
}

declare module "hono" {
  interface ContextVariableMap {
    state: AppLocalState;
  }
}

interface RateBucket {
  count: number;
  resetAt: number;
}

function clientIp(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded != null) return forwarded.split(",")[0]!.trim();
  const real = c.req.header("x-real-ip");
  if (real != null) return real.trim();
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function requestLogger(logger: LoggerType): MiddlewareHandler {
  return async (c, next) => {
    const start = Date.now();

    await next();

    const duration = Date.now() - start;
    const query = c.req.query();
    const hasQuery = Object.keys(query).length > 0;

    logger.info("request", {
      id: c.get("requestId"),
      method: c.req.method,
      path: c.req.path,
      query: hasQuery ? JSON.stringify(query) : undefined,
      status: c.res.status,
      duration: `${duration}ms`,
      ip: clientIp(c),
      slow: duration >= SLOW_REQUEST_MS ? "true" : undefined,
      ua: c.req.header("user-agent")?.slice(0, 50),
    });
  };
}

export function rateLimiter({ config }: Pick<AppContext, "config">): MiddlewareHandler {
  const rateBuckets = new Map<string, RateBucket>();
  let nextRateBucketCleanup = 0;

  return async (c, next) => {
    if (config.APP_ENV !== "production") return next();
    if (c.req.path === "/healthz" || c.req.path === "/health-check") return next();

    const ip = clientIp(c);
    if (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1") return next();

    const now = Date.now();
    if (now >= nextRateBucketCleanup) {
      for (const [address, recorded] of rateBuckets) {
        if (recorded.resetAt <= now) rateBuckets.delete(address);
      }
      nextRateBucketCleanup = now + RATE_WINDOW_MS;
    }
    const bucket = rateBuckets.get(ip);
    if (bucket == null || bucket.resetAt <= now) {
      rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
      c.header("RateLimit-Limit", String(RATE_MAX));
      c.header("RateLimit-Remaining", String(RATE_MAX - 1));
      c.header("RateLimit-Reset", String(Math.ceil(RATE_WINDOW_MS / 1000)));
      return next();
    }

    bucket.count++;
    const remaining = Math.max(0, RATE_MAX - bucket.count);
    c.header("RateLimit-Limit", String(RATE_MAX));
    c.header("RateLimit-Remaining", String(remaining));
    c.header("RateLimit-Reset", String(Math.ceil((bucket.resetAt - now) / 1000)));

    if (bucket.count > RATE_MAX) {
      const acceptsJson = c.req.header("accept")?.includes("application/json");
      const isJsonRequest = c.req.header("content-type")?.includes("application/json");
      if (acceptsJson || isJsonRequest || c.req.path.startsWith("/api/")) {
        return c.json(
          {
            status: "fail" as const,
            request_url: c.req.url,
            message: "Too many requests, please try again later.",
            errors: [],
            data: [],
          },
          429,
        );
      }
      return renderRateLimitPage(c);
    }

    return next();
  };
}

export function appLocalState({
  config,
  routeStatus,
}: Pick<AppContext, "config" | "routeStatus">): MiddlewareHandler {
  const currentYear = new Date().getFullYear();
  return async (c, next) => {
    c.set("state", {
      domain: config.APP_DOMAIN,
      currentYear,
      env: config.APP_ENV,
      routeHealth: routeStatus.getHealth(),
    });
    await next();
  };
}

export function cacheControl(maxAgeSeconds: number): MiddlewareHandler {
  return async (c, next) => {
    c.header("Cache-Control", `public, max-age=${maxAgeSeconds}, stale-while-revalidate=60`);
    await next();
  };
}

export const noCache: MiddlewareHandler = async (c, next) => {
  c.header("Cache-Control", "no-store, private");
  c.header("Pragma", "no-cache");
  await next();
};

export const notFoundHandler: NotFoundHandler = (c) => {
  const isApiRoute = c.req.path.includes("/api/");
  if (!isApiRoute) {
    return renderErrorPage(c, {
      statusCode: 404,
      heading: "Page not found",
      message: "The page you're looking for doesn't exist or has been moved.",
    });
  }
  return c.json(
    {
      status: "fail" as const,
      request_url: c.req.url,
      message: "The resource does not exist!",
      errors: [],
      data: [],
    },
    404,
  );
};

export function errorHandler({
  config,
  logger,
}: Pick<AppContext, "config" | "logger">): ErrorHandler {
  const isDevelopment = config.APP_ENV === "development";
  return (err, c) => {
    let statusCode = 500;
    let message =
      "The server encountered an internal error and was unable to complete your request.";

    if (err instanceof ZodError) {
      statusCode = 400;
      message = err.message;
    } else if (err instanceof HTTPException) {
      statusCode = err.status;
      message = err.message;
    } else if (err instanceof Error) {
      message = isDevelopment ? err.stack || err.message : message;
    }

    const isApiRoute = c.req.path.includes("/api/");
    const isHealthcheck = c.req.path === "/health-check" || c.req.path === "/healthz";

    if (err instanceof Error && (isApiRoute || statusCode >= 500)) {
      logger.error(err);
    }

    if (!isApiRoute && !isHealthcheck) {
      const showStack = isDevelopment && statusCode >= 500 && err instanceof Error;
      return renderErrorPage(c, {
        statusCode,
        heading: "Something went wrong",
        message: "The server encountered an error and was unable to complete your request.",
        errorStack: showStack ? (err.stack ?? null) : null,
      });
    }

    return c.json(
      {
        status: "fail" as const,
        request_url: c.req.url,
        message,
        errors: err instanceof ZodError ? err.issues : [],
        data: [],
      },
      statusCode as ContentfulStatusCode,
    );
  };
}
