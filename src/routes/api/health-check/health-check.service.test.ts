import { describe, expect, it } from "bun:test";

import { createTestContext, createTestLogger } from "../../../tests/fixtures.ts";
import { createHealthCheckService } from "./health-check.service.ts";

describe("health-check service", () => {
  it("reports ready while the snapshot answers", () => {
    const { healthCheck } = createTestContext();
    expect(healthCheck.isReady()).toBe(true);
    expect(healthCheck.getHealthCheck().data).toBe("ready");
  });

  it("reports loading and logs when the snapshot query fails", () => {
    const logger = createTestLogger();
    const failure = new Error("disk I/O error");
    const healthCheck = createHealthCheckService({
      repository: {
        check() {
          throw failure;
        },
      },
      logger,
    });
    expect(healthCheck.isReady()).toBe(false);
    expect(healthCheck.getHealthCheck().data).toBe("loading");
    expect(logger.error).toHaveBeenCalledWith("health-check: snapshot query failed", failure);
  });
});
