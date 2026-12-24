import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";

import type { AppContext } from "../../../context.ts";
import {
  errorContent,
  jsonContent,
  paginatedDataResponse,
  successResponse,
} from "../api.schemas.ts";
import {
  CompareData,
  PersonalBests,
  Progression,
  UserListData,
  UserProfile,
  UserRank,
  getCompareValidation,
  getUserParamValidation,
  getUserQueryValidation,
  getUsersValidation,
  userUnitsQueryValidation,
} from "./users.schema.ts";

export function createUsersRoutes({ users }: Pick<AppContext, "users">) {
  const app = new OpenAPIHono();

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/users",
      request: { query: getUsersValidation },
      responses: {
        200: {
          description: "Paginated list of lifters (optionally filtered by ?search=)",
          ...jsonContent(paginatedDataResponse(UserListData)),
        },
        400: { description: "Validation error", ...errorContent },
        429: { description: "Rate limit exceeded", ...errorContent },
      },
      tags: ["Users"],
      summary: "List lifters (paginated, optional case-insensitive ?search=)",
    }),
    (c) => {
      const query = c.req.valid("query");
      const { data, pagination } = users.listLifters(query);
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

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/users/compare",
      request: { query: getCompareValidation },
      responses: {
        200: {
          description: "Side-by-side comparison",
          ...jsonContent(successResponse(CompareData)),
        },
        400: { description: "Validation error", ...errorContent },
        404: { description: "Lifter not found", ...errorContent },
        429: { description: "Rate limit exceeded", ...errorContent },
      },
      tags: ["Users"],
      summary: "Compare two athletes side-by-side",
    }),
    (c) => {
      const query = c.req.valid("query");
      const result = users.compare(query);
      if (!result.found) {
        const missing = result.missing === "a" ? query.a : query.b;
        throw new HTTPException(404, { message: `Lifter "${missing}" not found` });
      }
      return c.json(
        {
          status: "success" as const,
          request_url: c.req.url,
          message: "The resource was returned successfully!",
          data: result.data,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/users/{username}/progression",
      request: {
        params: getUserParamValidation,
        query: userUnitsQueryValidation,
      },
      responses: {
        200: {
          description: "Chronological progression",
          ...jsonContent(successResponse(Progression)),
        },
        404: { description: "Lifter not found", ...errorContent },
      },
      tags: ["Users"],
      summary: "Get an athlete's competition progression over time",
    }),
    (c) => {
      const { username } = c.req.valid("param");
      const { units = "lbs" } = c.req.valid("query");
      const data = users.getProgression(username, units);
      if (data == null) throw new HTTPException(404, { message: `Lifter "${username}" not found` });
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

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/users/{username}/personal-bests",
      request: {
        params: getUserParamValidation,
        query: userUnitsQueryValidation,
      },
      responses: {
        200: { description: "PBs by equipment", ...jsonContent(successResponse(PersonalBests)) },
        404: { description: "Lifter not found", ...errorContent },
      },
      tags: ["Users"],
      summary: "Get an athlete's personal bests grouped by equipment",
    }),
    (c) => {
      const { username } = c.req.valid("param");
      const { units = "lbs" } = c.req.valid("query");
      const data = users.getPersonalBests(username, units);
      if (data == null) throw new HTTPException(404, { message: `Lifter "${username}" not found` });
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

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/users/{username}/rank",
      request: { params: getUserParamValidation },
      responses: {
        200: { description: "Per-metric ranks", ...jsonContent(successResponse(UserRank)) },
        404: { description: "Lifter not found", ...errorContent },
      },
      tags: ["Users"],
      summary: "Get an athlete's global ranking",
    }),
    (c) => {
      const { username } = c.req.valid("param");
      const data = users.getRank(username);
      if (data == null) throw new HTTPException(404, { message: `Lifter "${username}" not found` });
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

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/users/{username}",
      request: {
        params: getUserParamValidation,
        query: getUserQueryValidation,
      },
      responses: {
        200: {
          description: "Profile + competition history",
          ...jsonContent(successResponse(UserProfile)),
        },
        404: { description: "Lifter not found", ...errorContent },
        429: { description: "Rate limit exceeded", ...errorContent },
      },
      tags: ["Users"],
      summary: "Get athlete profile by username",
    }),
    (c) => {
      const { username } = c.req.valid("param");
      const query = c.req.valid("query");
      const data = users.getUser(username, query);
      if (data == null) throw new HTTPException(404, { message: `Lifter "${username}" not found` });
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
