import type { ServerConfig } from "./config.ts";
import { openSnapshot } from "./data/database.ts";
import {
  createFederationsRepository,
  createFederationsService,
} from "./routes/api/federations/index.ts";
import {
  createHealthCheckRepository,
  createHealthCheckService,
  createRouteStatusService,
} from "./routes/api/health-check/index.ts";
import { createMeetsRepository, createMeetsService } from "./routes/api/meets/index.ts";
import { createRecordsRepository, createRecordsService } from "./routes/api/records/index.ts";
import { createRankingsRepository, createRankingsService } from "./routes/api/rankings/index.ts";
import { createStatusService } from "./routes/api/status/index.ts";
import { createUsersRepository, createUsersService } from "./routes/api/users/index.ts";
import type { LoggerType } from "./utils/logger.ts";

interface ContextOptions {
  readonly config: ServerConfig;
  readonly logger: LoggerType;
}

export function createContext({ config, logger }: ContextOptions) {
  const snapshot = openSnapshot(config.DATABASE_FILE);
  return {
    config,
    logger,
    healthCheck: createHealthCheckService({
      repository: createHealthCheckRepository(snapshot),
      logger,
    }),
    routeStatus: createRouteStatusService({ baseUrl: `http://127.0.0.1:${config.APP_PORT}` }),
    status: createStatusService({ metadata: snapshot.metadata }),
    federations: createFederationsService({
      repository: createFederationsRepository(snapshot),
      metadata: snapshot.metadata,
    }),
    meets: createMeetsService({
      repository: createMeetsRepository(snapshot),
      metadata: snapshot.metadata,
    }),
    records: createRecordsService({ repository: createRecordsRepository(snapshot) }),
    users: createUsersService({
      repository: createUsersRepository(snapshot),
      metadata: snapshot.metadata,
    }),
    rankings: createRankingsService({ repository: createRankingsRepository(snapshot) }),
    close() {
      snapshot.client.close();
    },
  };
}

export type AppContext = ReturnType<typeof createContext>;
