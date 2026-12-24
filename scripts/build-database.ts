import { buildDatabase } from "../src/data/database-builder.ts";
import { DATABASE_FILE } from "../src/data/database-files.ts";
import { createLogger } from "../src/utils/logger.ts";

await buildDatabase({ databaseFile: DATABASE_FILE, logger: createLogger() });
