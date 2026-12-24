import type { LoggerType } from "../../../utils/logger.ts";
import type { createHealthCheckRepository } from "./health-check.repository.ts";

export interface HealthCheckData {
  uptime: number;
  timestamp: number;
  data: "ready" | "loading";
}

export function createHealthCheckService({
  repository,
  logger,
}: {
  repository: ReturnType<typeof createHealthCheckRepository>;
  logger: Pick<LoggerType, "error">;
}) {
  function isReady(): boolean {
    try {
      return repository.check() != null;
    } catch (error) {
      logger.error("health-check: snapshot query failed", error);
      return false;
    }
  }

  function getHealthCheck(): HealthCheckData {
    return {
      uptime: process.uptime(),
      timestamp: Date.now(),
      data: isReady() ? "ready" : "loading",
    };
  }

  return { getHealthCheck, isReady };
}
