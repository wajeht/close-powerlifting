import { pagination as paginationConfig } from "../../../config.ts";
import {
  RANKING_EQUIPMENT_DEFINITIONS,
  RANKING_EVENT_DEFINITIONS,
  RANKING_SEX_DEFINITIONS,
} from "../../../data/leaderboard-definitions.ts";
import type { RankMetric } from "../../../data/types.ts";
import { parseWeightClass } from "../../../data/weight-class.ts";
import { buildPagination, inUnits, type Pagination, type Units } from "../../../utils/helpers.ts";
import type { createRankingsRepository, RankingFilter, RankingRow } from "./rankings.repository.ts";
import type {
  GetFilteredRankingsParamType,
  GetFilteredRankingsQueryType,
  GetRankingsType,
} from "./rankings.schema.ts";

const PRECOMPUTED_RANKING_METRIC: RankMetric = "dots";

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

export function createRankingsService({
  repository,
}: {
  repository: ReturnType<typeof createRankingsRepository>;
}) {
  function getRankings(query: GetRankingsType) {
    const units: Units = query.units ?? "lbs";
    const filter = rankingFilter(query);
    const metric = SORT_TO_METRIC[query.sort ?? "by-dots"];
    const { count, list } = rankingSource(metric, filter);
    const pagination = buildPagination(
      count(),
      query.current_page ?? 1,
      query.per_page ?? paginationConfig.defaultPerPage,
    );
    return { data: list(pagination).map((row) => formatRankingRow(row, units)), pagination };
  }

  // Unfiltered and common equipment rankings are precomputed in the snapshot.
  function rankingSource(metric: RankMetric, filter: RankingFilter) {
    if (canUseGlobalRanking(filter))
      return {
        count: () => repository.countAll(metric),
        list: (pagination: Pagination) => repository.listAll(metric, pagination),
      };
    if (canUsePrecomputedFilter(metric, filter))
      return {
        count: () => repository.countPrecomputed(metric, filter),
        list: (pagination: Pagination) => repository.listPrecomputed(metric, filter, pagination),
      };
    return {
      count: () => repository.countFiltered(metric, filter),
      list: (pagination: Pagination) => repository.listFiltered(metric, filter, pagination),
    };
  }

  function getFilteredRankings(
    params: GetFilteredRankingsParamType,
    query: GetFilteredRankingsQueryType,
  ) {
    return getRankings({ ...query, ...params });
  }

  function getRank(rank: number) {
    if (rank < 1) return null;
    const [row] = repository.listAll("dots", { from: rank, to: rank });
    return row == null ? null : formatRankingRow(row, "lbs");
  }

  function getMaxRank(): number {
    return repository.countAll("dots");
  }

  return { getRankings, getFilteredRankings, getRank, getMaxRank };
}

function rankingFilter(query: GetRankingsType): RankingFilter {
  const equipment = RANKING_EQUIPMENT_DEFINITIONS.find(({ key }) => key === query.equipment);
  const sex = RANKING_SEX_DEFINITIONS.find(({ key }) => key === query.sex);
  const event = RANKING_EVENT_DEFINITIONS.find(({ key }) => key === query.event);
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

function toSlug(value: string): string {
  return value.toLowerCase().replace(REGEX_SLUG_STRIP, "");
}

function formatRankingRow(row: RankingRow, units: Units) {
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
