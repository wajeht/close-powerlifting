import { pagination as paginationConfig } from "../../../config.ts";
import type { SnapshotMetadata } from "../../../data/database.ts";
import { buildPagination, inUnits, type Units } from "../../../utils/helpers.ts";
import type { createMeetsRepository, MeetEntryRow, MeetSummaryRow } from "./meets.repository.ts";
import type {
  GetMeetHighlightsQueryType,
  GetMeetParamType,
  GetMeetQueryType,
  ListMeetsQueryType,
} from "./meets.schema.ts";

const REGEX_SLUG_STRIP = /[^a-z0-9]/g;

export function createMeetsService({
  repository,
  metadata,
}: {
  repository: ReturnType<typeof createMeetsRepository>;
  metadata: SnapshotMetadata;
}) {
  function listMeets(query: ListMeetsQueryType) {
    const { federation, from, to, country, state, search } = query;
    const filters = {
      federationSlug: federation == null ? undefined : toSlug(federation),
      from,
      to,
      country,
      state,
      search,
    };
    const isFiltered = Object.values(filters).some((value) => value != null);
    const pagination = buildPagination(
      isFiltered ? repository.count(filters) : metadata.meets,
      query.current_page ?? 1,
      query.per_page ?? paginationConfig.defaultPerPage,
    );
    const rows = repository.list(
      filters,
      query.sort === "date-asc" ? "ASC" : "DESC",
      pagination.per_page,
      Math.max(0, pagination.from - 1),
    );
    return { data: rows.map(toMeetSummary), pagination };
  }

  function getMeet(params: GetMeetParamType, query: GetMeetQueryType) {
    const meet = repository.get(meetPath(params));
    if (meet == null) return null;
    const units: Units = query.units ?? "lbs";
    const entries = repository.entries(meet.id, query.sort ?? "place");

    return {
      path: meet.path,
      meet_name: meet.meet_name,
      federation: meet.federation,
      parent_federation: meet.parent_federation,
      date: meet.date,
      country: meet.meet_country,
      state: meet.meet_state,
      town: meet.meet_town,
      sanctioned: meet.sanctioned === 1,
      results: entries.map((entry) => formatMeetEntry(entry, units)),
    };
  }

  function getMeetHighlights(params: GetMeetParamType, query: GetMeetHighlightsQueryType) {
    const meet = repository.get(meetPath(params));
    if (meet == null) return null;
    const units: Units = query.units ?? "lbs";
    const entries = repository.entries(meet.id, "place");

    return {
      path: meet.path,
      meet_name: meet.meet_name,
      federation: meet.federation,
      date: meet.date,
      highlights: {
        best_total: bestByField(entries, "total_kg", units),
        best_squat: bestByField(entries, "best3_squat_kg", units),
        best_bench: bestByField(entries, "best3_bench_kg", units),
        best_deadlift: bestByField(entries, "best3_deadlift_kg", units),
        best_dots: bestByField(entries, "dots", units),
      },
    };
  }

  return { listMeets, getMeet, getMeetHighlights };
}

function meetPath({ federation, date, slug }: GetMeetParamType): string {
  return `${federation.toLowerCase()}/${date}/${slug.toLowerCase()}`;
}

function toMeetSummary(meet: MeetSummaryRow) {
  return {
    path: meet.path,
    meet_name: meet.meet_name,
    federation: meet.federation,
    date: meet.date,
    country: meet.meet_country,
    state: meet.meet_state,
    town: meet.meet_town,
    sanctioned: meet.sanctioned === 1,
  };
}

function formatMeetEntry(entry: MeetEntryRow, units: Units) {
  return {
    username: entry.username,
    name: entry.name,
    sex: entry.sex,
    age: entry.age,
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
}

function bestByField(
  entries: MeetEntryRow[],
  field: "total_kg" | "best3_squat_kg" | "best3_bench_kg" | "best3_deadlift_kg" | "dots",
  units: Units,
) {
  let best: MeetEntryRow | null = null;
  let bestValue = -Infinity;
  for (const entry of entries) {
    const value = entry[field];
    if (value == null || value <= bestValue) continue;
    bestValue = value;
    best = entry;
  }
  if (best == null) return null;
  return {
    username: best.username,
    name: best.name,
    equipment: best.equipment,
    weight_class_kg: best.weight_class_kg,
    weight_class_over: best.weight_class_over === 1,
    value: field === "dots" ? bestValue : inUnits(bestValue, units),
  };
}

function toSlug(value: string): string {
  return value.toLowerCase().replace(REGEX_SLUG_STRIP, "");
}
