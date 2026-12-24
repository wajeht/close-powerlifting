import { OpenAPIHono } from "@hono/zod-openapi";

import type { AppContext } from "../../context.ts";
import { createSnapshotResponseCache } from "./snapshot-response-cache.ts";
import { createFederationsRoutes } from "./federations/index.ts";
import { createHealthCheckRoutes } from "./health-check/index.ts";
import { createMeetsRoutes } from "./meets/index.ts";
import { createRankingsRoutes } from "./rankings/index.ts";
import { createRecordsRoutes } from "./records/index.ts";
import { createStatusRoutes } from "./status/index.ts";
import { createUsersRoutes } from "./users/index.ts";

export function createApi(context: AppContext) {
  const app = new OpenAPIHono();
  app.use("/api/*", createSnapshotResponseCache());
  app.route("/", createStatusRoutes(context));
  app.route("/", createHealthCheckRoutes(context));
  app.route("/", createRankingsRoutes(context));
  app.route("/", createRecordsRoutes(context));
  app.route("/", createUsersRoutes(context));
  app.route("/", createMeetsRoutes(context));
  app.route("/", createFederationsRoutes(context));
  return app;
}
