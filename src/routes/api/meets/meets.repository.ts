import type { Snapshot } from "../../../data/database.ts";
import type { Entry } from "../../../data/types.ts";

export interface MeetFilters {
  federationSlug?: string;
  from?: string;
  to?: string;
  country?: string;
  state?: string;
  search?: string;
}

export interface MeetSummaryRow {
  path: string;
  federation: string;
  date: string;
  meet_name: string;
  meet_country: string | null;
  meet_state: string | null;
  meet_town: string | null;
  sanctioned: number;
}

interface MeetRow extends MeetSummaryRow {
  id: number;
  parent_federation: string | null;
}

export interface MeetEntryRow {
  username: string;
  name: string;
  sex: Entry["sex"];
  age: number | null;
  event: Entry["event"];
  equipment: Entry["equipment"];
  weight_class_kg: number | null;
  weight_class_over: number;
  bodyweight_kg: number | null;
  best3_squat_kg: number | null;
  best3_bench_kg: number | null;
  best3_deadlift_kg: number | null;
  total_kg: number | null;
  dots: number | null;
  place_rank: number | null;
  place_status: string | null;
}

const entryOrder = {
  place: "e.place_rank IS NULL ASC, e.place_rank ASC, e.total_kg DESC",
  "by-total": "e.total_kg DESC",
  "by-dots": "e.dots DESC",
} as const;

export type MeetEntrySort = keyof typeof entryOrder;

export function createMeetsRepository({ client }: Pick<Snapshot, "client">) {
  return {
    count(filters: MeetFilters): number {
      const { where, values } = meetConditions(filters);
      return client
        .query<{ count: number }, string[]>(`SELECT COUNT(*) AS count FROM meets ${where}`)
        .get(...values)!.count;
    },
    list(filters: MeetFilters, direction: "ASC" | "DESC", limit: number, offset: number) {
      const { where, values } = meetConditions(filters);
      return client
        .query<MeetSummaryRow, Array<string | number>>(
          `SELECT path, federation, date, meet_name, meet_country, meet_state, meet_town, sanctioned
           FROM meets ${where}
           ORDER BY date ${direction}
           LIMIT ? OFFSET ?`,
        )
        .all(...values, limit, offset);
    },
    get: (path: string) =>
      client
        .query<MeetRow, [string]>(
          `SELECT id, path, federation, parent_federation, date, meet_name,
             meet_country, meet_state, meet_town, sanctioned
           FROM meets
           WHERE path = ?`,
        )
        .get(path),
    entries: (meetId: number, sort: MeetEntrySort) =>
      client
        .query<MeetEntryRow, [number]>(
          `SELECT l.username, l.name, e.sex, e.age, e.event, e.equipment,
             e.weight_class_kg, e.weight_class_over, e.bodyweight_kg,
             e.best3_squat_kg, e.best3_bench_kg, e.best3_deadlift_kg,
             e.total_kg, e.dots, e.place_rank, e.place_status
           FROM entries AS e
           INNER JOIN lifters AS l ON l.id = e.lifter_id
           WHERE e.meet_id = ?
           ORDER BY ${entryOrder[sort]}`,
        )
        .all(meetId),
  };
}

function meetConditions({ federationSlug, from, to, country, state, search }: MeetFilters) {
  const conditions: string[] = [];
  const values: string[] = [];
  function add(condition: string, value: string | undefined) {
    if (value == null) return;
    conditions.push(condition);
    values.push(value);
  }
  add("federation_slug = ?", federationSlug);
  add("date >= ?", from);
  add("date <= ?", to);
  add("LOWER(meet_country) = ?", country?.toLowerCase());
  add("LOWER(meet_state) = ?", state?.toLowerCase());
  add("meet_name LIKE ?", search == null ? undefined : `%${search}%`);
  return { where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", values };
}
