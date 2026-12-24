import { OpenAPIHono } from "@hono/zod-openapi";

import type { AppContext } from "../context.ts";
import { createApi } from "./api/index.ts";
import { createGeneralRoutes } from "./general/index.ts";

export function createRoutes(context: AppContext) {
  return new OpenAPIHono().route("/", createGeneralRoutes(context)).route("/", createApi(context));
}
