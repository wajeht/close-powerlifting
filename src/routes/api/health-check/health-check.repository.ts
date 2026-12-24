import type { Snapshot } from "../../../data/database.ts";

export function createHealthCheckRepository({ client }: Pick<Snapshot, "client">) {
  const check = client.query<{ value: string }, []>("SELECT value FROM metadata LIMIT 1");
  return { check: () => check.get() };
}
