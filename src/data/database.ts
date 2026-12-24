import { Database } from "bun:sqlite";
import { existsSync } from "fs";

import { DATABASE_SCHEMA_VERSION } from "./database-files.ts";

export interface SnapshotMetadata {
  schemaVersion: number;
  sourceLastModified: string | null;
  builtAt: string;
  lifters: number;
  meets: number;
  entries: number;
  federations: number;
  records: number;
}

export function openSnapshot(filename: string) {
  if (!existsSync(filename))
    throw new Error(`SQLite snapshot ${filename} not found. Run \`bun run database:build\`.`);

  const client = new Database(filename, { readonly: true, strict: true });
  try {
    client.exec("PRAGMA mmap_size = 1073741824; PRAGMA cache_size = -16000;");
    const metadata = readMetadata(client);
    if (metadata.schemaVersion !== DATABASE_SCHEMA_VERSION)
      throw new Error(
        `SQLite snapshot schema ${metadata.schemaVersion} is not supported; expected ${DATABASE_SCHEMA_VERSION}`,
      );
    return { client, metadata, hasBroadRankingCounts: hasTable(client, "broad_ranking_counts") };
  } catch (error) {
    client.close();
    throw error;
  }
}

export type Snapshot = ReturnType<typeof openSnapshot>;

function hasTable(client: Database, name: string): boolean {
  return (
    client.query("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name) != null
  );
}

function readMetadata(client: Database): SnapshotMetadata {
  const rows = client.query<{ key: string; value: string }, []>("SELECT key, value FROM metadata");
  const values = new Map(rows.all().map((row) => [row.key, row.value]));
  return {
    schemaVersion: numberMetadata(values, "schema_version"),
    sourceLastModified: nullableMetadata(values, "source_last_modified"),
    builtAt: stringMetadata(values, "built_at"),
    lifters: numberMetadata(values, "lifters"),
    meets: numberMetadata(values, "meets"),
    entries: numberMetadata(values, "entries"),
    federations: numberMetadata(values, "federations"),
    records: numberMetadata(values, "records"),
  };
}

function stringMetadata(values: Map<string, string>, key: string): string {
  const value = values.get(key);
  if (value == null || value.length === 0) {
    throw new Error(`SQLite snapshot metadata is missing ${key}`);
  }
  return value;
}

function nullableMetadata(values: Map<string, string>, key: string): string | null {
  const value = values.get(key);
  return value == null || value.length === 0 ? null : value;
}

function numberMetadata(values: Map<string, string>, key: string): number {
  const value = stringMetadata(values, key);
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    throw new Error(`SQLite snapshot metadata ${key} is not a number`);
  }
  return parsed;
}
