import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";

import type { AppContext } from "../../../context.ts";
import {
  ValidationErrorResponseSchema,
  errorContent,
  jsonContent,
  paginatedResponse,
  successResponse,
} from "../api.schemas.ts";
import {
  RankingEntry,
  getFilteredRankingsParamValidation,
  getFilteredRankingsQueryValidation,
  getRankValidation,
  getRankingsValidation,
  type GetFilteredRankingsParamType,
} from "./rankings.schema.ts";

// The 6 cumulative-filter routes share an identical createRoute shape modulo
// which path params they declare — keep this helper to avoid 6x duplication.
const filterRouteShape = (path: string, paramKeys: ReadonlyArray<string>) =>
  createRoute({
    method: "get",
    path,
    request: {
      params: getFilteredRankingsParamValidation.pick(
        Object.fromEntries(paramKeys.map((k) => [k, true])) as never,
      ),
      query: getFilteredRankingsQueryValidation,
    },
    responses: {
      200: { description: "Filtered rankings", ...jsonContent(paginatedResponse(RankingEntry)) },
      400: { description: "Validation error", ...jsonContent(ValidationErrorResponseSchema) },
    },
    tags: ["Rankings"],
    summary: `Filter rankings by ${paramKeys.join(", ")}`,
    description:
      "Each athlete appears once, using their best entry within all path and query filters. Country matches the athlete's recorded country, case-insensitively. Omit tested to include both tested and untested entries.",
  });

export function createRankingsRoutes({ rankings }: Pick<AppContext, "rankings">) {
  const app = new OpenAPIHono();

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/rankings",
      request: { query: getRankingsValidation },
      responses: {
        200: { description: "Rankings list", ...jsonContent(paginatedResponse(RankingEntry)) },
        400: { description: "Validation error", ...jsonContent(ValidationErrorResponseSchema) },
        429: { description: "Rate limit exceeded", ...errorContent },
      },
      tags: ["Rankings"],
      summary: "Get rankings with flexible filters, scoring, and pagination",
      description:
        "Combine any query filters independently. Each athlete appears once, using their best entry within the selected filters. Results default to descending DOTS. Example: /api/rankings?equipment=raw&sex=women&tested=true&country=USA&sort=by-total&units=kg. Existing /api/rankings/filter/... URLs remain supported.",
    }),
    (c) => {
      const query = c.req.valid("query");
      const { data, pagination } = rankings.getRankings(query);
      return c.json(
        {
          status: "success" as const,
          request_url: c.req.url,
          message: "The resource was returned successfully!",
          data,
          pagination,
        },
        200,
      );
    },
  );

  const filterRoutes = [
    filterRouteShape(
      "/api/rankings/filter/{equipment}/{sex}/{weight_class}/{year}/{event}/{sort}",
      ["equipment", "sex", "weight_class", "year", "event", "sort"],
    ),
    filterRouteShape("/api/rankings/filter/{equipment}/{sex}/{weight_class}/{year}/{event}", [
      "equipment",
      "sex",
      "weight_class",
      "year",
      "event",
    ]),
    filterRouteShape("/api/rankings/filter/{equipment}/{sex}/{weight_class}/{year}", [
      "equipment",
      "sex",
      "weight_class",
      "year",
    ]),
    filterRouteShape("/api/rankings/filter/{equipment}/{sex}/{weight_class}", [
      "equipment",
      "sex",
      "weight_class",
    ]),
    filterRouteShape("/api/rankings/filter/{equipment}/{sex}", ["equipment", "sex"]),
    filterRouteShape("/api/rankings/filter/{equipment}", ["equipment"]),
  ];

  for (const route of filterRoutes) {
    app.openapi(route, (c) => {
      const params: GetFilteredRankingsParamType = c.req.valid("param");
      const query = c.req.valid("query");
      const { data, pagination } = rankings.getFilteredRankings(params, query);
      return c.json(
        {
          status: "success" as const,
          request_url: c.req.url,
          message: "The resource was returned successfully!",
          data,
          pagination,
        },
        200,
      );
    });
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/rankings/{rank}",
      request: { params: getRankValidation },
      responses: {
        200: { description: "Single ranking entry", ...jsonContent(successResponse(RankingEntry)) },
        400: { description: "Validation error", ...jsonContent(ValidationErrorResponseSchema) },
        404: { description: "Rank out of range", ...errorContent },
        429: { description: "Rate limit exceeded", ...errorContent },
      },
      tags: ["Rankings"],
      summary: "Get a single ranking by position",
    }),
    (c) => {
      const { rank: rawRank } = c.req.valid("param");
      const rank = parseInt(rawRank, 10);
      const data = rankings.getRank(rank);
      if (data == null) {
        const maxRank = rankings.getMaxRank();
        throw new HTTPException(404, {
          message: `Rank ${rawRank} is out of range (max=${maxRank})`,
        });
      }
      return c.json(
        {
          status: "success" as const,
          request_url: c.req.url,
          message: "The resource was returned successfully!",
          data,
        },
        200,
      );
    },
  );

  return app;
}
