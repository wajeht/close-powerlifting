import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";

import type { AppContext } from "../../../context.ts";
import { jsonContent, successResponse } from "../api.schemas.ts";

const StatusData = z
  .object({
    lifters: z.number(),
    meets: z.number(),
    entries: z.number(),
    federations: z.number(),
    records: z.number(),
    source_last_modified: z.string().nullable(),
    ingested_at: z.string().nullable(),
  })
  .openapi("StatusData");

export function createStatusRoutes({ status }: Pick<AppContext, "status">) {
  const app = new OpenAPIHono();

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/status",
      responses: {
        200: {
          description: "Snapshot metadata + counts",
          ...jsonContent(successResponse(StatusData)),
        },
      },
      tags: ["Status"],
      summary: "Get data source status and statistics",
      description:
        "Returns counts of every entity in the SQLite snapshot plus the upstream `Last-Modified` header from the OpenPowerlifting bulk CSV that produced it.",
    }),
    (c) => {
      return c.json(
        {
          status: "success" as const,
          request_url: c.req.url,
          message: "The resource was returned successfully!",
          data: status.getStatus(),
        },
        200,
      );
    },
  );

  return app;
}
