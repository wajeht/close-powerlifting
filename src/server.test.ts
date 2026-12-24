import { expect, it } from "bun:test";

import { createHttpServer } from "./server.ts";
import { createTestContext } from "./tests/fixtures.ts";

it("starts and stops with the context", async () => {
  const context = createTestContext();
  const server = createHttpServer({ context, port: 0 });
  const bound = server.start();

  const response = await fetch(`http://127.0.0.1:${bound.port}/healthz`);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: "ok", data: "ready" });

  await server.stop();
  expect(context.healthCheck.isReady()).toBe(false);
  expect(context.logger.info).toHaveBeenCalledWith("Server shutdown complete");
});
