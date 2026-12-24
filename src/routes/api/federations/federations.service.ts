import { pagination as paginationConfig } from "../../../config.ts";
import type { SnapshotMetadata } from "../../../data/database.ts";
import { buildPagination } from "../../../utils/helpers.ts";
import type { createFederationsRepository, FederationRow } from "./federations.repository.ts";
import type { GetFederationMeetsQueryType, GetFederationsType } from "./federations.schema.ts";

const REGEX_SLUG_STRIP = /[^a-z0-9]/g;

export interface FederationDetail extends FederationRow {
  meets: Array<{
    path: string;
    meet_name: string;
    date: string;
    country: string | null;
    state: string | null;
    town: string | null;
    sanctioned: boolean;
  }>;
}

export interface FederationStats {
  slug: string;
  code: string;
  parent_slug: string | null;
  total_meets: number;
  meets_by_year: Array<{ year: number; meet_count: number }>;
}

export function createFederationsService({
  repository,
  metadata,
}: {
  repository: ReturnType<typeof createFederationsRepository>;
  metadata: SnapshotMetadata;
}) {
  function getFederations(query: GetFederationsType) {
    const pagination = buildPagination(
      metadata.federations,
      query.current_page ?? 1,
      query.per_page ?? paginationConfig.defaultPerPage,
    );
    const data = repository.list(pagination.per_page, Math.max(0, pagination.from - 1));
    return { data, pagination };
  }

  function getFederation(
    federation: string,
    query: GetFederationMeetsQueryType,
  ): FederationDetail | null {
    const slug = toSlug(federation);
    const row = repository.get(slug);
    if (row == null) return null;

    const meets = repository.meets(slug, query.year);
    return {
      slug: row.slug,
      code: row.code,
      parent_slug: row.parent_slug,
      meet_count: meets.length,
      meets: meets.map((meet) => ({
        path: meet.path,
        meet_name: meet.meet_name,
        date: meet.date,
        country: meet.meet_country,
        state: meet.meet_state,
        town: meet.meet_town,
        sanctioned: meet.sanctioned === 1,
      })),
    };
  }

  function getFederationStats(federation: string): FederationStats | null {
    const slug = toSlug(federation);
    const row = repository.get(slug);
    if (row == null) return null;

    return {
      slug: row.slug,
      code: row.code,
      parent_slug: row.parent_slug,
      total_meets: row.meet_count,
      meets_by_year: repository.meetsByYear(slug),
    };
  }

  return { getFederations, getFederation, getFederationStats };
}

function toSlug(value: string): string {
  return value.toLowerCase().replace(REGEX_SLUG_STRIP, "");
}
