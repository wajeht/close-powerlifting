import type { Knex } from "knex";

import type { DatabaseState, DataStoreType } from "../../../data/database";
import type { Entry, RankMetric, Sex } from "../../../data/types";
import { parseWeightClass } from "../../../data/weight-class";
import {
  RANKING_EQUIPMENT_DEFINITIONS,
  RANKING_EVENT_DEFINITIONS,
  RANKING_SEX_DEFINITIONS,
  fieldForRankMetric,
  type RankingEquipmentDefinition,
  type RankingEventDefinition,
  type RankingSexDefinition,
} from "../../../data/leaderboard-definitions";
import { type Pagination, type Units, buildPagination, inUnits } from "../../../utils/helpers";
import { configuration } from "../../../configuration";
import type {
  GetFilteredRankingsParamType,
  GetFilteredRankingsQueryType,
  GetRankingsType,
} from "./rankings.schema";

const { defaultPerPage } = configuration.pagination;
const PRECOMPUTED_RANKING_METRIC: RankMetric = "dots";
const INDEXED_PAGE_MAX_RANK = 1_000;
const INDEXED_PAGE_MIN_LIFTERS = 10_000;

const SORT_TO_METRIC: Record<NonNullable<GetRankingsType["sort"]>, RankMetric> = {
  "by-dots": "dots",
  "by-wilks": "wilks",
  "by-glossbrenner": "glossbrenner",
  "by-goodlift": "goodlift",
  "by-total": "total",
  "by-squat": "squat",
  "by-bench": "bench",
  "by-deadlift": "deadlift",
};

const REGEX_SLUG_STRIP = /[^a-z0-9]/g;

interface RankingFilter {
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

interface RankingRow {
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

interface CountRow {
  count: string | number;
}

export function createRankingsService(store: DataStoreType) {
  async function getRankings(query: GetRankingsType): Promise<{
    data: unknown[];
    pagination: Pagination;
  }> {
    const state = store.get();
    const { db } = state;
    const units: Units = query.units ?? "lbs";
    const filter = buildRankingFilter(query);
    const metric = SORT_TO_METRIC[query.sort ?? "by-dots"];
    const currentPage = query.current_page ?? 1;
    const perPage = query.per_page ?? defaultPerPage;

    if (canUseGlobalRanking(filter)) {
      const total = await countGlobalRanking(db, metric);
      const pagination = buildPagination(total, currentPage, perPage);
      const rows = await selectGlobalRanking(db, metric, pagination);
      return {
        data: rows.map((row) => buildRankingRow(row, units)),
        pagination,
      };
    }

    return filteredRankingWithPagination(state, metric, filter, units, currentPage, perPage);
  }

  async function getFilteredRankings(
    params: GetFilteredRankingsParamType,
    query: GetFilteredRankingsQueryType,
  ): Promise<{ data: unknown[]; pagination: Pagination }> {
    return getRankings({ ...query, ...params });
  }

  async function getRank(rank: number): Promise<Record<string, unknown> | null> {
    const { db } = store.get();
    if (rank < 1) return null;
    const rows = await selectGlobalRanking(db, "dots", { from: rank, to: rank });
    return rows[0] == null ? null : buildRankingRow(rows[0], "lbs");
  }

  async function getMaxRank(): Promise<number> {
    return countGlobalRanking(store.get().db, "dots");
  }

  return { getRankings, getFilteredRankings, getRank, getMaxRank };
}

function buildRankingFilter(query: GetRankingsType): RankingFilter {
  const equipment = findRankingEquipment(query.equipment);
  const sex = findRankingSex(query.sex);
  const event = findRankingEvent(query.event);
  const weightClass = parseWeightClass(query.weight_class);
  return {
    equipmentKey: equipment?.key ?? null,
    equipmentValues: equipment?.equipment ?? null,
    sexKey: sex?.key ?? null,
    sex: sex?.sex ?? null,
    weightClassKg: weightClass?.kilograms ?? null,
    weightClassOver: weightClass?.over ?? null,
    yearPrefix: query.year == null ? null : `${query.year}-`,
    eventValues: event?.events ?? null,
    ageClass: query.age_class ?? null,
    federation: query.federation == null ? null : toSlug(query.federation),
    tested: query.tested ?? null,
    country: query.country?.toLowerCase() ?? null,
  };
}

function canUseGlobalRanking(filter: RankingFilter): boolean {
  return (
    filter.equipmentValues == null &&
    filter.sex == null &&
    filter.weightClassKg == null &&
    filter.yearPrefix == null &&
    filter.eventValues == null &&
    filter.ageClass == null &&
    filter.federation == null &&
    filter.tested == null &&
    filter.country == null
  );
}

async function countGlobalRanking(db: Knex, metric: RankMetric): Promise<number> {
  const row = await db<CountRow>("metric_counts").where("metric", metric).select("count").first();
  return Number(row?.count ?? 0);
}

async function selectGlobalRanking(
  db: Knex,
  metric: RankMetric,
  pagination: Pick<Pagination, "from" | "to">,
): Promise<RankingRow[]> {
  return db("lifter_bests as lb")
    .join("entries as e", "e.id", "lb.entry_id")
    .join("lifters as l", "l.id", "lb.lifter_id")
    .join("meets as m", "m.id", "e.meet_id")
    .where("lb.metric", metric)
    .whereBetween("lb.rank", [pagination.from, pagination.to])
    .orderBy("lb.rank", "asc")
    .select({
      rank: "lb.rank",
      username: "l.username",
      name: "l.name",
      sex: "e.sex",
      age: "e.age",
      bodyweight_kg: "e.bodyweight_kg",
      weight_class_kg: "e.weight_class_kg",
      weight_class_over: "e.weight_class_over",
      tested: "e.tested",
      equipment: "e.equipment",
      event: "e.event",
      best3_squat_kg: "e.best3_squat_kg",
      best3_bench_kg: "e.best3_bench_kg",
      best3_deadlift_kg: "e.best3_deadlift_kg",
      total_kg: "e.total_kg",
      dots: "e.dots",
      wilks: "e.wilks",
      glossbrenner: "e.glossbrenner",
      goodlift: "e.goodlift",
      federation: "m.federation",
      meet_path: "m.path",
      meet_name: "m.meet_name",
      meet_date: "m.date",
      lifter_country: "e.lifter_country",
    });
}

async function filteredRankingWithPagination(
  state: DatabaseState,
  metric: RankMetric,
  filter: RankingFilter,
  units: Units,
  currentPage: number,
  perPage: number,
): Promise<{ data: unknown[]; pagination: Pagination }> {
  const { db } = state;
  if (canUsePrecomputedFilter(metric, filter)) {
    const total = await countPrecomputedFilteredRanking(db, metric, filter);
    const pagination = buildPagination(total, currentPage, perPage);
    const rows = await selectPrecomputedFilteredRanking(db, metric, filter, pagination);
    return {
      data: rows.map((row) => buildRankingRow(row, units)),
      pagination,
    };
  }

  const total = await countFilteredRanking(state, metric, filter);
  const pagination = buildPagination(total, currentPage, perPage);
  const rows = await selectFilteredRanking(db, metric, filter, pagination);
  return {
    data: rows.map((row) => buildRankingRow(row, units)),
    pagination,
  };
}

function canUsePrecomputedFilter(metric: RankMetric, filter: RankingFilter): boolean {
  return (
    metric === PRECOMPUTED_RANKING_METRIC &&
    filter.equipmentKey != null &&
    filter.yearPrefix == null &&
    filter.eventValues == null &&
    filter.federation == null &&
    filter.tested == null &&
    filter.country == null &&
    !(filter.weightClassKg != null && filter.ageClass != null)
  );
}

async function countPrecomputedFilteredRanking(
  db: Knex,
  metric: RankMetric,
  filter: RankingFilter,
): Promise<number> {
  if (filter.equipmentKey == null) return 0;
  const row = await db<{ rank: number }>("ranking_filter_bests")
    .where("metric", metric)
    .where("equipment_key", filter.equipmentKey)
    .where("sex_key", filter.sexKey ?? "all")
    .modify((query) => applyPrecomputedDimensionFilter(query, filter))
    .select("rank")
    .orderBy("rank", "desc")
    .first();
  return row?.rank ?? 0;
}

async function selectPrecomputedFilteredRanking(
  db: Knex,
  metric: RankMetric,
  filter: RankingFilter,
  pagination: Pagination,
): Promise<RankingRow[]> {
  if (filter.equipmentKey == null) return [];
  return db("ranking_filter_bests as rb")
    .join("entries as e", "e.id", "rb.entry_id")
    .join("lifters as l", "l.id", "e.lifter_id")
    .join("meets as m", "m.id", "e.meet_id")
    .where("rb.metric", metric)
    .where("rb.equipment_key", filter.equipmentKey)
    .where("rb.sex_key", filter.sexKey ?? "all")
    .modify((query) => applyPrecomputedDimensionFilter(query, filter, "rb"))
    .whereBetween("rb.rank", [pagination.from, pagination.to])
    .orderBy("rb.rank", "asc")
    .select({
      rank: "rb.rank",
      username: "l.username",
      name: "l.name",
      sex: "e.sex",
      age: "e.age",
      bodyweight_kg: "e.bodyweight_kg",
      weight_class_kg: "e.weight_class_kg",
      weight_class_over: "e.weight_class_over",
      tested: "e.tested",
      equipment: "e.equipment",
      event: "e.event",
      best3_squat_kg: "e.best3_squat_kg",
      best3_bench_kg: "e.best3_bench_kg",
      best3_deadlift_kg: "e.best3_deadlift_kg",
      total_kg: "e.total_kg",
      dots: "e.dots",
      wilks: "e.wilks",
      glossbrenner: "e.glossbrenner",
      goodlift: "e.goodlift",
      federation: "m.federation",
      meet_path: "m.path",
      meet_name: "m.meet_name",
      meet_date: "m.date",
      lifter_country: "e.lifter_country",
    });
}

function applyPrecomputedDimensionFilter(
  query: Knex.QueryBuilder,
  filter: RankingFilter,
  alias?: string,
): void {
  const prefix = alias == null ? "" : `${alias}.`;
  if (filter.weightClassKg == null) {
    query.whereNull(`${prefix}weight_class_kg`);
    query.whereNull(`${prefix}weight_class_over`);
  } else {
    query.where(`${prefix}weight_class_kg`, filter.weightClassKg);
    query.where(`${prefix}weight_class_over`, filter.weightClassOver ? 1 : 0);
  }

  if (filter.ageClass == null) {
    query.whereNull(`${prefix}age_class`);
  } else {
    query.where(`${prefix}age_class`, filter.ageClass);
  }
}

async function countFilteredRanking(
  { db, hasBroadRankingCounts }: DatabaseState,
  metric: RankMetric,
  filter: RankingFilter,
): Promise<number> {
  if (hasBroadRankingCounts && isBroadRankingFilter(filter)) {
    const tested = filter.tested == null ? -1 : Number(filter.tested);
    const row = await db<CountRow>("broad_ranking_counts")
      .where("tested", tested)
      .where("country", filter.country ?? "")
      .select({ count: metric })
      .first();
    return Number(row?.count ?? 0);
  }

  const { sql, bindings } = filteredEntriesSql(metric, filter);
  const result = await db.raw<CountRow[]>(
    `SELECT COUNT(DISTINCT e.lifter_id) AS count ${sql}`,
    bindings,
  );
  return Number(result[0]?.count ?? 0);
}

async function selectFilteredRanking(
  db: Knex,
  metric: RankMetric,
  filter: RankingFilter,
  pagination: Pagination,
): Promise<RankingRow[]> {
  if (pagination.items === 0) return [];
  const { sql, bindings } = filteredRankingPageSql(metric, filter, pagination);
  const rows = await db.raw<Omit<RankingRow, "rank">[]>(
    `
      WITH page AS (${sql})
      SELECT l.username, l.name, e.sex, e.age, e.bodyweight_kg,
        e.weight_class_kg, e.weight_class_over, e.tested, e.equipment, e.event,
        e.best3_squat_kg, e.best3_bench_kg, e.best3_deadlift_kg, e.total_kg,
        e.dots, e.wilks, e.glossbrenner, e.goodlift, e.lifter_country,
        m.federation, m.path AS meet_path, m.meet_name, m.date AS meet_date
      FROM page p
      JOIN entries e ON e.id = p.entry_id
      JOIN lifters l ON l.id = e.lifter_id
      JOIN meets m ON m.id = e.meet_id
      ORDER BY p.value DESC, p.entry_id ASC
    `,
    bindings.concat([pagination.per_page, pagination.from - 1]),
  );
  return rows.map((row, index) => ({ ...row, rank: pagination.from + index }));
}

function filteredRankingPageSql(
  metric: RankMetric,
  filter: RankingFilter,
  pagination: Pagination,
): { sql: string; bindings: Knex.RawBinding[] } {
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
      bindings: candidate.bindings.concat(better.bindings),
    };
  }

  const { sql, bindings } = filteredEntriesSql(metric, filter);
  return {
    sql: `WITH candidates AS (
        SELECT e.id AS entry_id, e.${field} AS value,
          ROW_NUMBER() OVER (PARTITION BY e.lifter_id ORDER BY e.${field} DESC, e.id ASC) AS lifter_rank
        ${sql}
      )
      SELECT entry_id, value FROM candidates WHERE lifter_rank = 1
      ORDER BY value DESC, entry_id ASC LIMIT ? OFFSET ?`,
    bindings,
  };
}

function filteredEntriesSql(
  metric: RankMetric,
  filter: RankingFilter,
  entryAlias = "e",
  scanEntries = isBroadRankingFilter(filter),
): { sql: string; bindings: Knex.RawBinding[] } {
  const field = fieldForRankMetric(metric);
  const meetAlias = `${entryAlias}_meet`;
  const where = [`${entryAlias}.${field} IS NOT NULL`];
  const bindings: Knex.RawBinding[] = [];

  if (filter.equipmentValues != null) {
    where.push(`${entryAlias}.equipment IN (${filter.equipmentValues.map(() => "?").join(", ")})`);
    bindings.push(...filter.equipmentValues);
  }
  if (filter.sex != null) {
    where.push(`${entryAlias}.sex = ?`);
    bindings.push(filter.sex);
  }
  if (filter.weightClassKg != null) {
    where.push(`${entryAlias}.weight_class_kg = ?`);
    bindings.push(filter.weightClassKg);
    where.push(`${entryAlias}.weight_class_over = ?`);
    bindings.push(filter.weightClassOver ? 1 : 0);
  }
  if (filter.eventValues != null) {
    where.push(`${entryAlias}.event IN (${filter.eventValues.map(() => "?").join(", ")})`);
    bindings.push(...filter.eventValues);
  }
  if (filter.ageClass != null) {
    where.push(`${entryAlias}.age_class = ?`);
    bindings.push(filter.ageClass);
  }
  if (filter.yearPrefix != null) {
    where.push(`${meetAlias}.date LIKE ?`);
    bindings.push(`${filter.yearPrefix}%`);
  }
  if (filter.federation != null) {
    where.push(`${meetAlias}.federation_slug = ?`);
    bindings.push(filter.federation);
  }
  if (filter.tested != null) {
    where.push(`${entryAlias}.tested = ?`);
    bindings.push(filter.tested ? 1 : 0);
  }
  if (filter.country != null) {
    where.push(`LOWER(${entryAlias}.lifter_country) = ?`);
    bindings.push(filter.country);
  }

  return {
    sql: `FROM entries ${entryAlias} ${scanEntries ? "NOT INDEXED" : ""}
      ${filter.yearPrefix != null || filter.federation != null ? `JOIN meets ${meetAlias} ON ${meetAlias}.id = ${entryAlias}.meet_id` : ""}
      WHERE ${where.join(" AND ")}`,
    bindings,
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

function toSlug(value: string): string {
  return value.toLowerCase().replace(REGEX_SLUG_STRIP, "");
}

function findRankingEquipment(value: string | undefined): RankingEquipmentDefinition | null {
  if (value == null) return null;
  for (const definition of RANKING_EQUIPMENT_DEFINITIONS) {
    if (definition.key === value) return definition;
  }
  return null;
}

function findRankingSex(value: string | undefined): RankingSexDefinition | null {
  if (value == null) return null;
  for (const definition of RANKING_SEX_DEFINITIONS) {
    if (definition.key === value) return definition;
  }
  return null;
}

function findRankingEvent(value: string | undefined): RankingEventDefinition | null {
  if (value == null) return null;
  for (const definition of RANKING_EVENT_DEFINITIONS) {
    if (definition.key === value) return definition;
  }
  return null;
}

function buildRankingRow(row: RankingRow, units: Units) {
  return {
    rank: row.rank,
    username: row.username,
    name: row.name,
    sex: row.sex,
    age: row.age,
    bodyweight: inUnits(row.bodyweight_kg, units),
    weight_class_kg: row.weight_class_kg,
    weight_class_over: row.weight_class_over === 1,
    tested: row.tested === 1,
    equipment: row.equipment,
    event: row.event,
    squat: inUnits(row.best3_squat_kg, units),
    bench: inUnits(row.best3_bench_kg, units),
    deadlift: inUnits(row.best3_deadlift_kg, units),
    total: inUnits(row.total_kg, units),
    dots: row.dots,
    wilks: row.wilks,
    glossbrenner: row.glossbrenner,
    goodlift: row.goodlift,
    federation: row.federation,
    meet_path: row.meet_path,
    meet_name: row.meet_name,
    meet_date: row.meet_date,
    country: row.lifter_country,
    units,
  };
}
