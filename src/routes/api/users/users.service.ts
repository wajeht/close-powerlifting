import { pagination as paginationConfig } from "../../../config.ts";
import type { SnapshotMetadata } from "../../../data/database.ts";
import { RANKING_METRIC_DEFINITIONS } from "../../../data/leaderboard-definitions.ts";
import { buildPagination, inUnits, type Units } from "../../../utils/helpers.ts";
import type { createUsersRepository, LifterEntryRow, LifterRow } from "./users.repository.ts";
import type { GetCompareType, GetUserQueryType, GetUsersType } from "./users.schema.ts";

const MIN_INDEXED_SEARCH_LENGTH = 3;

export function createUsersService({
  repository,
  metadata,
}: {
  repository: ReturnType<typeof createUsersRepository>;
  metadata: SnapshotMetadata;
}) {
  function listLifters(query: GetUsersType) {
    const text = query.search?.trim() ?? "";
    const currentPage = query.current_page ?? 1;
    const perPage = query.per_page ?? paginationConfig.defaultPerPage;

    if (text.length === 0) {
      const pagination = buildPagination(metadata.lifters, currentPage, perPage);
      return { data: repository.list(perPage, Math.max(0, pagination.from - 1)), pagination };
    }
    const isIndexed = text.length >= MIN_INDEXED_SEARCH_LENGTH;
    const total = isIndexed ? repository.countSearch(text) : repository.countMatching(text);
    const pagination = buildPagination(total, currentPage, perPage);
    const offset = Math.max(0, pagination.from - 1);
    const data = isIndexed
      ? repository.search(text, perPage, offset)
      : repository.listMatching(text, perPage, offset);
    return { data, pagination };
  }

  function getUser(username: string, query: GetUserQueryType) {
    const lifter = findLifter(username);
    if (lifter == null) return null;
    const units: Units = query.units ?? "lbs";
    const includeAttempts = query.include_attempts === "true";
    const entries = repository.entries(lifter.id, "DESC");
    return {
      ...profileSummary(lifter, entries, units),
      competition_results: entries.map((entry) =>
        formatCompetitionRow(entry, units, includeAttempts),
      ),
    };
  }

  function getProgression(username: string, units: Units) {
    const lifter = findLifter(username);
    if (lifter == null) return null;

    const entries = repository.entries(lifter.id, "ASC");
    let runningSquat = -Infinity;
    let runningBench = -Infinity;
    let runningDeadlift = -Infinity;
    let runningTotal = -Infinity;
    let runningDots = -Infinity;
    const out: unknown[] = [];
    for (const entry of entries) {
      if ((entry.best3_squat_kg ?? -Infinity) > runningSquat)
        runningSquat = entry.best3_squat_kg ?? runningSquat;
      if ((entry.best3_bench_kg ?? -Infinity) > runningBench)
        runningBench = entry.best3_bench_kg ?? runningBench;
      if ((entry.best3_deadlift_kg ?? -Infinity) > runningDeadlift)
        runningDeadlift = entry.best3_deadlift_kg ?? runningDeadlift;
      if ((entry.total_kg ?? -Infinity) > runningTotal)
        runningTotal = entry.total_kg ?? runningTotal;
      if ((entry.dots ?? -Infinity) > runningDots) runningDots = entry.dots ?? runningDots;
      out.push({
        date: entry.meet_date,
        meet_name: entry.meet_name,
        meet_path: entry.meet_path,
        federation: entry.federation,
        event: entry.event,
        equipment: entry.equipment,
        weight_class_kg: entry.weight_class_kg,
        weight_class_over: entry.weight_class_over === 1,
        bodyweight: inUnits(entry.bodyweight_kg, units),
        squat: inUnits(entry.best3_squat_kg, units),
        bench: inUnits(entry.best3_bench_kg, units),
        deadlift: inUnits(entry.best3_deadlift_kg, units),
        total: inUnits(entry.total_kg, units),
        dots: entry.dots,
        place: entry.place_rank ?? entry.place_status,
        running_pb: {
          squat: inUnits(Number.isFinite(runningSquat) ? runningSquat : null, units),
          bench: inUnits(Number.isFinite(runningBench) ? runningBench : null, units),
          deadlift: inUnits(Number.isFinite(runningDeadlift) ? runningDeadlift : null, units),
          total: inUnits(Number.isFinite(runningTotal) ? runningTotal : null, units),
          dots: Number.isFinite(runningDots) ? runningDots : null,
        },
        units,
      });
    }
    return {
      username: lifter.username,
      name: lifter.name,
      meets: entries.length,
      progression: out,
    };
  }

  function getPersonalBests(username: string, units: Units) {
    const lifter = findLifter(username);
    if (lifter == null) return null;
    const entries = repository.entries(lifter.id, "DESC");
    const byEquipment = new Map<string, LifterEntryRow[]>();
    for (const entry of entries) {
      const list = byEquipment.get(entry.equipment);
      if (list == null) byEquipment.set(entry.equipment, [entry]);
      else list.push(entry);
    }
    const groups = Array.from(byEquipment, ([equipment, list]) => ({
      equipment,
      meets: list.length,
      personal_best: bestPerMetric(list, units),
    }));
    return {
      username: lifter.username,
      name: lifter.name,
      total_meets: entries.length,
      by_equipment: groups,
    };
  }

  function getRank(username: string) {
    const lifter = findLifter(username);
    if (lifter == null) return null;

    const rankByMetric = new Map(repository.ranks(lifter.id).map((row) => [row.metric, row.rank]));
    const countByMetric = new Map(repository.rankCounts().map((row) => [row.metric, row.count]));
    const ranks: Record<string, { rank: number; out_of: number } | null> = {};
    for (const { metric } of RANKING_METRIC_DEFINITIONS) {
      const rank = rankByMetric.get(metric);
      const outOf = countByMetric.get(metric);
      ranks[metric] = rank == null || outOf == null ? null : { rank, out_of: outOf };
    }

    return { username: lifter.username, name: lifter.name, ranks };
  }

  function compare(query: GetCompareType) {
    const a = findLifter(query.a);
    if (a == null) return { found: false, missing: "a" } as const;
    const b = findLifter(query.b);
    if (b == null) return { found: false, missing: "b" } as const;
    const units: Units = query.units ?? "lbs";
    const aProfile = profileSummary(a, repository.entries(a.id, "DESC"), units);
    const bProfile = profileSummary(b, repository.entries(b.id, "DESC"), units);
    return {
      found: true as const,
      data: {
        a: aProfile,
        b: bProfile,
        deltas: {
          squat: numericDelta(aProfile.personal_best.squat, bProfile.personal_best.squat),
          bench: numericDelta(aProfile.personal_best.bench, bProfile.personal_best.bench),
          deadlift: numericDelta(aProfile.personal_best.deadlift, bProfile.personal_best.deadlift),
          total: numericDelta(aProfile.personal_best.total, bProfile.personal_best.total),
          dots: numericDelta(aProfile.personal_best.dots, bProfile.personal_best.dots),
        },
      },
    };
  }

  function findLifter(username: string): LifterRow | null {
    return repository.get(username.toLowerCase());
  }

  return { listLifters, getUser, getProgression, getPersonalBests, getRank, compare };
}

interface PersonalBest {
  squat: number | null;
  bench: number | null;
  deadlift: number | null;
  total: number | null;
  dots: number | null;
  wilks: number | null;
  units: Units;
}

function bestPerMetric(entries: LifterEntryRow[], units: Units): PersonalBest {
  function best(
    field:
      "best3_squat_kg" | "best3_bench_kg" | "best3_deadlift_kg" | "total_kg" | "dots" | "wilks",
  ): number | null {
    let max: number | null = null;
    for (const entry of entries) {
      const value = entry[field];
      if (value != null && (max == null || value > max)) max = value;
    }
    return max;
  }
  return {
    squat: inUnits(best("best3_squat_kg"), units),
    bench: inUnits(best("best3_bench_kg"), units),
    deadlift: inUnits(best("best3_deadlift_kg"), units),
    total: inUnits(best("total_kg"), units),
    dots: best("dots"),
    wilks: best("wilks"),
    units,
  };
}

function profileSummary(lifter: LifterRow, entries: LifterEntryRow[], units: Units) {
  return {
    username: lifter.username,
    name: lifter.name,
    total_entries: entries.length,
    first_meet: entries.length > 0 ? entries[entries.length - 1]!.meet_date : null,
    last_meet: entries.length > 0 ? entries[0]!.meet_date : null,
    personal_best: bestPerMetric(entries, units),
  };
}

function numericDelta(a: number | null, b: number | null): number | null {
  if (a == null || b == null) return null;
  return Math.round((a - b) * 100) / 100;
}

function formatCompetitionRow(entry: LifterEntryRow, units: Units, includeAttempts: boolean) {
  const base: Record<string, unknown> = {
    date: entry.meet_date,
    meet_name: entry.meet_name,
    meet_path: entry.meet_path,
    federation: entry.federation,
    event: entry.event,
    equipment: entry.equipment,
    weight_class_kg: entry.weight_class_kg,
    weight_class_over: entry.weight_class_over === 1,
    bodyweight: inUnits(entry.bodyweight_kg, units),
    squat: inUnits(entry.best3_squat_kg, units),
    bench: inUnits(entry.best3_bench_kg, units),
    deadlift: inUnits(entry.best3_deadlift_kg, units),
    total: inUnits(entry.total_kg, units),
    dots: entry.dots,
    place: entry.place_rank ?? entry.place_status,
    units,
  };
  if (includeAttempts) {
    base.attempts = {
      squat: [
        inUnits(entry.squat1_kg, units),
        inUnits(entry.squat2_kg, units),
        inUnits(entry.squat3_kg, units),
        inUnits(entry.squat4_kg, units),
      ],
      bench: [
        inUnits(entry.bench1_kg, units),
        inUnits(entry.bench2_kg, units),
        inUnits(entry.bench3_kg, units),
        inUnits(entry.bench4_kg, units),
      ],
      deadlift: [
        inUnits(entry.deadlift1_kg, units),
        inUnits(entry.deadlift2_kg, units),
        inUnits(entry.deadlift3_kg, units),
        inUnits(entry.deadlift4_kg, units),
      ],
    };
  }
  return base;
}
