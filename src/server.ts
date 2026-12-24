import { createApp } from "./app.ts";
import type { AppContext } from "./context.ts";

interface ServerOptions {
  readonly context: AppContext;
  readonly port: number;
}

export function createHttpServer({ context, port }: ServerOptions) {
  const { logger } = context;
  const app = createApp(context);
  let server: ReturnType<typeof Bun.serve> | undefined;
  return {
    start() {
      server = Bun.serve({ fetch: app.fetch, port, idleTimeout: 120 });
      logger.info(`Server running at http://localhost:${server.port}`);
      return server;
    },
    async stop() {
      logger.info("Shutting down server gracefully");
      await server?.stop();
      context.close();
      logger.info("Server shutdown complete");
    },
  };
}
