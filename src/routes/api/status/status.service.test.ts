import { describe, expect, it } from "bun:test";

import { createTestContext } from "../../../tests/fixtures.ts";

describe("status service", () => {
  it("returns the counts of the loaded fixture", () => {
    expect(createTestContext().status.getStatus()).toMatchObject({
      lifters: 7,
      meets: 3,
      entries: 9,
      federations: 3,
    });
  });
});
