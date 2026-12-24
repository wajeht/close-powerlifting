import type { Snapshot } from "../../../data/database.ts";

export interface FederationRow {
  slug: string;
  code: string;
  parent_slug: string | null;
  meet_count: number;
}

interface FederationMeetRow {
  path: string;
  meet_name: string;
  date: string;
  meet_country: string | null;
  meet_state: string | null;
  meet_town: string | null;
  sanctioned: number;
}

interface YearCountRow {
  year: number;
  meet_count: number;
}

export function createFederationsRepository({ client }: Pick<Snapshot, "client">) {
  return {
    list: (limit: number, offset: number) =>
      client
        .query<FederationRow, [number, number]>(
          `SELECT slug, code, parent_slug, meet_count
           FROM federations
           ORDER BY meet_count DESC
           LIMIT ? OFFSET ?`,
        )
        .all(limit, offset),
    get: (slug: string) =>
      client
        .query<FederationRow, [string]>(
          "SELECT slug, code, parent_slug, meet_count FROM federations WHERE slug = ?",
        )
        .get(slug),
    meets: (slug: string, year?: number) =>
      client
        .query<FederationMeetRow, string[]>(
          `SELECT path, meet_name, date, meet_country, meet_state, meet_town, sanctioned
           FROM meets
           WHERE federation_slug = ? ${year == null ? "" : "AND date LIKE ?"}
           ORDER BY date DESC`,
        )
        .all(slug, ...(year == null ? [] : [`${year}-%`])),
    meetsByYear: (slug: string) =>
      client
        .query<YearCountRow, [string]>(
          `SELECT CAST(substr(date, 1, 4) AS INTEGER) AS year, COUNT(*) AS meet_count
           FROM meets
           WHERE federation_slug = ?
           GROUP BY substr(date, 1, 4)
           ORDER BY year DESC`,
        )
        .all(slug),
  };
}
