import type { Snapshot } from "../../../data/database.ts";
import { fieldForRankMetric } from "../../../data/leaderboard-definitions.ts";
import type { RankingSexDefinition } from "../../../data/leaderboard-definitions.ts";
import type { Entry, RankMetric, Sex } from "../../../data/types.ts";
import type { Pagination } from "../../../utils/helpers.ts";

const INDEXED_PAGE_MAX_RANK = 1_000;
const INDEXED_PAGE_MIN_LIFTERS = 10_000;

const entryColumns = `l.username, l.name, e.sex, e.age, e.bodyweight_kg,
  e.weight_class_kg, e.weight_class_over, e.tested, e.equipment, e.event,
  e.best3_squat_kg, e.best3_bench_kg, e.best3_deadlift_kg, e.total_kg,
  e.dots, e.wilks, e.glossbrenner, e.goodlift, e.lifter_country,
  m.federation, m.path AS meet_path, m.meet_name, m.date AS meet_date`;

type SqlValue = string | number;
type RankRange = Pick<Pagination, "from" | "to">;

export interface RankingFilter {
  equipmentKey: string | null;
  equipmentValues: ReadonlyArray<Entry["equipment"]> | null;
  sexKey: RankingSexDefinition["key"] | null;
  sex: Sex | null;
  weightClassKg: number | null;
  weightClassOver: boolean | null;
  yearPrefix: string | null;
  eventValues: ReadonlyArray<Entry["event"]> | null;
  ageClass: string | null;
  federation: string | null;
  tested: boolean | null;
  country: string | null;
}

export interface RankingRow {
  rank: number;
  username: string;
  name: string;
  sex: Entry["sex"];
  age: number | null;
  bodyweight_kg: number | null;
  weight_class_kg: number | null;
  weight_class_over: number;
  tested: number;
  equipment: Entry["equipment"];
  event: Entry["event"];
  best3_squat_kg: number | null;
  best3_bench_kg: number | null;
  best3_deadlift_kg: number | null;
  total_kg: number | null;
  dots: number | null;
  wilks: number | null;
  glossbrenner: number | null;
  goodlift: number | null;
  federation: string;
  meet_path: string;
  meet_name: string;
  meet_date: string;
  lifter_country: string | null;
}

export function createRankingsRepository({
  client,
  hasBroadRankingCounts,
}: Pick<Snapshot, "client" | "hasBroadRankingCounts">) {
  return {
    countAll: (metric: RankMetric) =>
      client
        .query<{ count: number }, [string]>("SELECT count FROM metric_counts WHERE metric = ?")
        .get(metric)?.count ?? 0,
    listAll: (metric: RankMetric, { from, to }: RankRange) =>
      client
        .query<RankingRow, [string, number, number]>(
          `SELECT lb.rank, ${entryColumns}
           FROM lifter_bests AS lb
           INNER JOIN entries AS e ON e.id = lb.entry_id
           INNER JOIN lifters AS l ON l.id = lb.lifter_id
           INNER JOIN meets AS m ON m.id = e.meet_id
           WHERE lb.metric = ? AND lb.rank BETWEEN ? AND ?
           ORDER BY lb.rank ASC`,
        )
        .all(metric, from, to),
    countPrecomputed(metric: RankMetric, filter: RankingFilter): number {
      const { where, values } = precomputedConditions(metric, filter);
      return (
        client
          .query<{ rank: number }, SqlValue[]>(
            `SELECT rb.rank FROM ranking_filter_bests AS rb
             WHERE ${where}
             ORDER BY rb.rank DESC
             LIMIT 1`,
          )
          .get(...values)?.rank ?? 0
      );
    },
    listPrecomputed(metric: RankMetric, filter: RankingFilter, { from, to }: RankRange) {
      const { where, values } = precomputedConditions(metric, filter);
      return client
        .query<RankingRow, SqlValue[]>(
          `SELECT rb.rank, ${entryColumns}
           FROM ranking_filter_bests AS rb
           INNER JOIN entries AS e ON e.id = rb.entry_id
           INNER JOIN lifters AS l ON l.id = e.lifter_id
           INNER JOIN meets AS m ON m.id = e.meet_id
           WHERE ${where} AND rb.rank BETWEEN ? AND ?
           ORDER BY rb.rank ASC`,
        )
        .all(...values, from, to);
    },
    countFiltered(metric: RankMetric, filter: RankingFilter): number {
      if (hasBroadRankingCounts && isBroadRankingFilter(filter)) {
        const tested = filter.tested == null ? -1 : Number(filter.tested);
        return (
          client
            .query<{ count: number }, [number, string]>(
              `SELECT ${metric} AS count FROM broad_ranking_counts WHERE tested = ? AND country = ?`,
            )
            .get(tested, filter.country ?? "")?.count ?? 0
        );
      }
      const { sql, values } = filteredEntriesSql(metric, filter);
      return client
        .query<{ count: number }, SqlValue[]>(`SELECT COUNT(DISTINCT e.lifter_id) AS count ${sql}`)
        .get(...values)!.count;
    },
    listFiltered(metric: RankMetric, filter: RankingFilter, pagination: Pagination): RankingRow[] {
      if (pagination.items === 0) return [];
      const { sql, values } = filteredRankingPageSql(metric, filter, pagination);
      return client
        .query<Omit<RankingRow, "rank">, SqlValue[]>(
          `WITH page AS (${sql})
           SELECT ${entryColumns}
           FROM page AS p
           INNER JOIN entries AS e ON e.id = p.entry_id
           INNER JOIN lifters AS l ON l.id = e.lifter_id
           INNER JOIN meets AS m ON m.id = e.meet_id
           ORDER BY p.value DESC, p.entry_id ASC`,
        )
        .all(...values, pagination.per_page, pagination.from - 1)
        .map((row, index) => ({ ...row, rank: pagination.from + index }));
    },
  };
}

function precomputedConditions(metric: RankMetric, filter: RankingFilter) {
  const conditions = ["rb.metric = ?", "rb.equipment_key = ?", "rb.sex_key = ?"];
  const values: SqlValue[] = [metric, filter.equipmentKey ?? "", filter.sexKey ?? "all"];
  if (filter.weightClassKg == null) {
    conditions.push("rb.weight_class_kg IS NULL", "rb.weight_class_over IS NULL");
  } else {
    conditions.push("rb.weight_class_kg = ?", "rb.weight_class_over = ?");
    values.push(filter.weightClassKg, filter.weightClassOver ? 1 : 0);
  }
  if (filter.ageClass == null) {
    conditions.push("rb.age_class IS NULL");
  } else {
    conditions.push("rb.age_class = ?");
    values.push(filter.ageClass);
  }
  return { where: conditions.join(" AND "), values };
}

function filteredRankingPageSql(
  metric: RankMetric,
  filter: RankingFilter,
  pagination: Pagination,
): { sql: string; values: SqlValue[] } {
  const field = fieldForRankMetric(metric);
  // For broad first pages the score index can stop once enough lifters qualify.
  if (
    (metric === "dots" || metric === "total") &&
    isBroadRankingFilter(filter) &&
    pagination.items >= INDEXED_PAGE_MIN_LIFTERS &&
    pagination.to <= INDEXED_PAGE_MAX_RANK
  ) {
    const candidate = filteredEntriesSql(metric, filter, "e", false);
    const better = filteredEntriesSql(metric, filter, "better", false);
    return {
      sql: `SELECT e.id AS entry_id, e.${field} AS value ${candidate.sql}
        AND NOT EXISTS (
          SELECT 1 ${better.sql} AND better.lifter_id = e.lifter_id
          AND (better.${field} > e.${field} OR (better.${field} = e.${field} AND better.id < e.id))
        )
        ORDER BY value DESC, entry_id ASC LIMIT ? OFFSET ?`,
      values: candidate.values.concat(better.values),
    };
  }

  const { sql, values } = filteredEntriesSql(metric, filter);
  return {
    sql: `WITH candidates AS (
        SELECT e.id AS entry_id, e.${field} AS value,
          ROW_NUMBER() OVER (PARTITION BY e.lifter_id ORDER BY e.${field} DESC, e.id ASC) AS lifter_rank
        ${sql}
      )
      SELECT entry_id, value FROM candidates WHERE lifter_rank = 1
      ORDER BY value DESC, entry_id ASC LIMIT ? OFFSET ?`,
    values,
  };
}

function filteredEntriesSql(
  metric: RankMetric,
  filter: RankingFilter,
  entryAlias = "e",
  scanEntries = isBroadRankingFilter(filter),
): { sql: string; values: SqlValue[] } {
  const field = fieldForRankMetric(metric);
  const meetAlias = `${entryAlias}_meet`;
  const where = [`${entryAlias}.${field} IS NOT NULL`];
  const values: SqlValue[] = [];

  if (filter.equipmentValues != null) {
    where.push(`${entryAlias}.equipment IN (${filter.equipmentValues.map(() => "?").join(", ")})`);
    values.push(...filter.equipmentValues);
  }
  if (filter.sex != null) {
    where.push(`${entryAlias}.sex = ?`);
    values.push(filter.sex);
  }
  if (filter.weightClassKg != null) {
    where.push(`${entryAlias}.weight_class_kg = ?`);
    values.push(filter.weightClassKg);
    where.push(`${entryAlias}.weight_class_over = ?`);
    values.push(filter.weightClassOver ? 1 : 0);
  }
  if (filter.eventValues != null) {
    where.push(`${entryAlias}.event IN (${filter.eventValues.map(() => "?").join(", ")})`);
    values.push(...filter.eventValues);
  }
  if (filter.ageClass != null) {
    where.push(`${entryAlias}.age_class = ?`);
    values.push(filter.ageClass);
  }
  if (filter.yearPrefix != null) {
    where.push(`${meetAlias}.date LIKE ?`);
    values.push(`${filter.yearPrefix}%`);
  }
  if (filter.federation != null) {
    where.push(`${meetAlias}.federation_slug = ?`);
    values.push(filter.federation);
  }
  if (filter.tested != null) {
    where.push(`${entryAlias}.tested = ?`);
    values.push(filter.tested ? 1 : 0);
  }
  if (filter.country != null) {
    where.push(`LOWER(${entryAlias}.lifter_country) = ?`);
    values.push(filter.country);
  }

  return {
    sql: `FROM entries ${entryAlias} ${scanEntries ? "NOT INDEXED" : ""}
      ${filter.yearPrefix != null || filter.federation != null ? `JOIN meets ${meetAlias} ON ${meetAlias}.id = ${entryAlias}.meet_id` : ""}
      WHERE ${where.join(" AND ")}`,
    values,
  };
}

function isBroadRankingFilter(filter: RankingFilter): boolean {
  return (
    (filter.country != null || filter.tested != null) &&
    filter.equipmentValues == null &&
    filter.sex == null &&
    filter.weightClassKg == null &&
    filter.eventValues == null &&
    filter.ageClass == null &&
    filter.yearPrefix == null &&
    filter.federation == null
  );
}
