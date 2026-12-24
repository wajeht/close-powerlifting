import { onTestFinished } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

export function createTemporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "close-powerlifting-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}
