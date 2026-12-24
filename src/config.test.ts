import { describe, expect, it } from "bun:test";

import { serverConfig } from "./config.ts";

describe("APP_DOMAIN", () => {
  it.each([
    ["closepowerlifting.com", "closepowerlifting.com"],
    ["https://closepowerlifting.com", "closepowerlifting.com"],
    ["https://closepowerlifting.com/", "closepowerlifting.com"],
    [" http://localhost:3000/ ", "localhost:3000"],
  ])("should read %j as %s", (value, domain) => {
    expect(serverConfig.parse({ APP_DOMAIN: value }).APP_DOMAIN).toBe(domain);
  });

  it("should default to localhost", () => {
    expect(serverConfig.parse({}).APP_DOMAIN).toBe("localhost");
  });

  it.each(["", "https://"])("should reject %j", (value) => {
    expect(serverConfig.safeParse({ APP_DOMAIN: value }).success).toBe(false);
  });
});
