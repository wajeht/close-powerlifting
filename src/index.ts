import { serverConfig } from "./config.ts";
import { createContext } from "./context.ts";
import { createHttpServer } from "./server.ts";
import { createLogger } from "./utils/logger.ts";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const logger = createLogger();
const parsed = serverConfig.safeParse(Bun.env);
if (!parsed.success) {
  const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
  logger.error(`Invalid configuration: ${fields}`);
  process.exit(1);
}
const config = parsed.data;
const context = createContext({ config, logger });
const server = createHttpServer({ context, port: config.APP_PORT });
server.start();
context.routeStatus.refresh();

async function stopServer(): Promise<void> {
  setTimeout(() => {
    logger.error("Could not close connections in time, forcefully shutting down");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  await server.stop();
}

for (const signal of ["SIGINT", "SIGTERM", "SIGQUIT"] as const)
  process.once(signal, () => void stopServer());
