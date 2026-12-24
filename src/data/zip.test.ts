import { describe, expect, it } from "bun:test";

import { createZip } from "../tests/zip.ts";
import { openZipFile } from "./zip.ts";

describe("openZipFile", () => {
  it("reads the first matching file and skips the others", async () => {
    const csv = "Name\n山田太郎\n".repeat(10_000);
    const archive = createZip({ "README.txt": "docs", "data/latest.csv": csv, "other.csv": "no" });

    const content = await openZipFile(archive, (name) => name.endsWith(".csv"));

    expect(await new Response(content).text()).toBe(csv);
  });

  it("returns null when nothing matches", async () => {
    const archive = createZip({ "README.txt": "docs" });
    expect(await openZipFile(archive, (name) => name.endsWith(".csv"))).toBeNull();
  });

  it.each(["", "not a zip archive, but longer than its end record"])(
    "rejects %j as an archive",
    async (content) => {
      await expect(openZipFile(new Blob([content]), () => true)).rejects.toThrow(
        "Invalid zip archive",
      );
    },
  );

  it("fails when the compressed data is damaged", async () => {
    const bytes = await createZip({ "a.csv": "Name\n".repeat(1000) }).bytes();
    bytes.fill(0xff, 40, 50);
    const content = await openZipFile(new Blob([bytes]), () => true);
    await expect(new Response(content).text()).rejects.toThrow();
  });
});
