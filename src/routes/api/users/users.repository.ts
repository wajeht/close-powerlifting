import type { Snapshot } from "../../../data/database.ts";
import type { Entry, RankMetric } from "../../../data/types.ts";

interface LifterNameRow {
  username: string;
  name: string;
}

export interface LifterRow extends LifterNameRow {
  id: number;
}

export interface LifterEntryRow {
  event: Entry["event"];
  equipment: Entry["equipment"];
  bodyweight_kg: number | null;
  weight_class_kg: number | null;
  weight_class_over: number;
  squat1_kg: number | null;
  squat2_kg: number | null;
  squat3_kg: number | null;
  squat4_kg: number | null;
  bench1_kg: number | null;
  bench2_kg: number | null;
  bench3_kg: number | null;
  bench4_kg: number | null;
  deadlift1_kg: number | null;
  deadlift2_kg: number | null;
  deadlift3_kg: number | null;
  deadlift4_kg: number | null;
  best3_squat_kg: number | null;
  best3_bench_kg: number | null;
  best3_deadlift_kg: number | null;
  total_kg: number | null;
  place_rank: number | null;
  place_status: string | null;
  dots: number | null;
  wilks: number | null;
  meet_path: string;
  meet_name: string;
  federation: string;
  meet_date: string;
}

export function createUsersRepository({ client }: Pick<Snapshot, "client">) {
  return {
    list: (limit: number, offset: number) =>
      client
        .query<LifterNameRow, [number, number]>(
          "SELECT username, name FROM lifters ORDER BY name ASC LIMIT ? OFFSET ?",
        )
        .all(limit, offset),
    countMatching: (text: string) =>
      client
        .query<{ count: number }, [string, string]>(
          "SELECT COUNT(*) AS count FROM lifters WHERE username LIKE ? OR name LIKE ?",
        )
        .get(`%${text}%`, `%${text}%`)!.count,
    listMatching: (text: string, limit: number, offset: number) =>
      client
        .query<LifterNameRow, [string, string, number, number]>(
          `SELECT username, name
           FROM lifters
           WHERE username LIKE ? OR name LIKE ?
           ORDER BY name ASC
           LIMIT ? OFFSET ?`,
        )
        .all(`%${text}%`, `%${text}%`, limit, offset),
    // The trigram index needs at least three characters.
    countSearch: (text: string) =>
      client
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM lifter_search WHERE lifter_search MATCH ?",
        )
        .get(searchPhrase(text))!.count,
    search: (text: string, limit: number, offset: number) =>
      client
        .query<LifterNameRow, [string, number, number]>(
          `SELECT l.username, l.name
           FROM lifter_search
           INNER JOIN lifters AS l ON l.id = lifter_search.rowid
           WHERE lifter_search MATCH ?
           ORDER BY l.name ASC
           LIMIT ? OFFSET ?`,
        )
        .all(searchPhrase(text), limit, offset),
    get: (username: string) =>
      client
        .query<LifterRow, [string]>("SELECT id, username, name FROM lifters WHERE username = ?")
        .get(username),
    entries: (lifterId: number, direction: "ASC" | "DESC") =>
      client
        .query<LifterEntryRow, [number]>(
          `SELECT e.event, e.equipment, e.bodyweight_kg, e.weight_class_kg, e.weight_class_over,
             e.squat1_kg, e.squat2_kg, e.squat3_kg, e.squat4_kg,
             e.bench1_kg, e.bench2_kg, e.bench3_kg, e.bench4_kg,
             e.deadlift1_kg, e.deadlift2_kg, e.deadlift3_kg, e.deadlift4_kg,
             e.best3_squat_kg, e.best3_bench_kg, e.best3_deadlift_kg, e.total_kg,
             e.place_rank, e.place_status, e.dots, e.wilks,
             m.path AS meet_path, m.meet_name, m.federation, m.date AS meet_date
           FROM entries AS e
           INNER JOIN meets AS m ON m.id = e.meet_id
           WHERE e.lifter_id = ?
           ORDER BY m.date ${direction}`,
        )
        .all(lifterId),
    ranks: (lifterId: number) =>
      client
        .query<{ metric: RankMetric; rank: number }, [number]>(
          "SELECT metric, rank FROM lifter_bests WHERE lifter_id = ?",
        )
        .all(lifterId),
    rankCounts: () =>
      client
        .query<{ metric: RankMetric; count: number }, []>("SELECT metric, count FROM metric_counts")
        .all(),
  };
}

function searchPhrase(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}
