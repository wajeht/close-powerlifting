import type { Database as DatabaseType } from "better-sqlite3";

import {
  EQUIPMENT_GROUP_DEFINITIONS,
  RANKING_EQUIPMENT_DEFINITIONS,
  RANKING_METRIC_DEFINITIONS,
  RECORD_CATEGORY_DEFINITIONS,
  RECORD_SEXES,
  type RankingEquipmentDefinition,
  type RankingMetricDefinition,
  type RecordCategoryDefinition,
} from "./leaderboard-definitions";
import type { Entry, Equipment, EquipmentGroup, RecordCategory, Sex } from "./types";

type CountableTable = "federations" | "records";
type EntryMetrics = [entryId: number, lifterId: number, ...values: Array<number | null>];

const PRECOMPUTED_RANKING_METRIC = "dots";

interface CountRow {
  count: number;
}

interface RecordSourceRow extends Record<RecordCategoryDefinition["field"], number | null> {
  id: number;
  sex: Sex;
  equipment: Equipment;
  event: Entry["event"];
  tested: number;
  age_class: string | null;
  weight_class_kg: number;
  weight_class_over: number;
}

interface RecordCandidate {
  entryId: number;
  value: number;
}

interface RecordPartition {
  sex: Sex;
  equipmentGroup: EquipmentGroup;
  ageClass: string | null;
  weightClassKg: number;
  weightClassOver: number;
  rankings: Map<RecordCategory, RecordCandidate[]>;
}

export function createDerivedTables(db: DatabaseType): void {
  createFederationsTable(db);
  createLifterSearchTable(db);
  createLifterBestsTable(db);
  createMetricCountsTable(db);
  createBroadRankingCountsTable(db);
  createRankingFilterBestsTable(db);
  createRecordsTable(db);
}

function createFederationsTable(db: DatabaseType): void {
  db.exec(`
    CREATE TABLE federations AS
    SELECT
      federation_slug AS slug,
      MIN(federation) AS code,
      MIN(parent_federation_slug) AS parent_slug,
      COUNT(*) AS meet_count
    FROM meets
    WHERE federation_slug <> ''
    GROUP BY federation_slug
    ORDER BY meet_count DESC;

    CREATE UNIQUE INDEX idx_federations_slug ON federations(slug);
  `);
}

function createLifterBestsTable(db: DatabaseType): void {
  db.exec(`
    CREATE TABLE lifter_bests (
      metric TEXT NOT NULL,
      lifter_id INTEGER NOT NULL,
      entry_id INTEGER NOT NULL,
      value REAL NOT NULL,
      rank INTEGER NOT NULL,
      PRIMARY KEY (metric, lifter_id)
    );
  `);

  const lifterIds = db
    .prepare<[], number>("SELECT DISTINCT lifter_id FROM entries ORDER BY lifter_id")
    .pluck()
    .all();
  const offsets = new Map<number, number>();
  for (const [offset, lifterId] of lifterIds.entries()) {
    offsets.set(lifterId, offset);
  }
  const bests = RANKING_METRIC_DEFINITIONS.map(({ metric }, index) => ({
    metric,
    column: index + 2,
    entryIds: new Float64Array(lifterIds.length).fill(Number.NaN),
    values: new Float64Array(lifterIds.length),
  }));
  const fields = RANKING_METRIC_DEFINITIONS.map(({ field }) => field);
  const entries = db
    .prepare<[], EntryMetrics>(`
    SELECT id, lifter_id, ${fields.join(", ")} FROM entries ORDER BY id
  `)
    .raw();

  // Entry ID order keeps the first entry when values tie.
  for (const row of entries.iterate()) {
    const [entryId, lifterId] = row;
    const offset = offsets.get(lifterId);
    if (offset == null) throw new Error(`Missing ranking offset for lifter ${lifterId}`);
    for (const { column, entryIds, values } of bests) {
      const value = row[column];
      if (value != null && (Number.isNaN(entryIds[offset]) || value > (values[offset] ?? 0))) {
        entryIds[offset] = entryId;
        values[offset] = value;
      }
    }
  }

  const insert = db.prepare(`
    INSERT INTO lifter_bests (metric, lifter_id, entry_id, value, rank) VALUES (?, ?, ?, ?, ?)
  `);
  db.transaction(() => {
    for (const { metric, entryIds, values } of bests) {
      const rankedOffsets: number[] = [];
      for (let offset = 0; offset < lifterIds.length; offset++) {
        if (!Number.isNaN(entryIds[offset])) rankedOffsets.push(offset);
      }
      rankedOffsets.sort(
        (left, right) =>
          (values[right] ?? 0) - (values[left] ?? 0) ||
          (entryIds[left] ?? 0) - (entryIds[right] ?? 0),
      );
      let rank = 1;
      for (const offset of rankedOffsets) {
        insert.run(metric, lifterIds[offset], entryIds[offset], values[offset], rank++);
      }
    }
  })();

  db.exec(`
    CREATE UNIQUE INDEX idx_lifter_bests_metric_rank ON lifter_bests(metric, rank);
    CREATE INDEX idx_lifter_bests_lifter ON lifter_bests(lifter_id);
  `);
}

function createLifterSearchTable(db: DatabaseType): void {
  db.exec(`
    CREATE VIRTUAL TABLE lifter_search USING fts5(
      username,
      name,
      content='lifters',
      content_rowid='id',
      tokenize='trigram'
    );

    INSERT INTO lifter_search(rowid, username, name)
    SELECT id, username, name
    FROM lifters;
  `);
}

function createMetricCountsTable(db: DatabaseType): void {
  db.exec(`
    CREATE TABLE metric_counts AS
    SELECT metric, COUNT(*) AS count
    FROM lifter_bests
    GROUP BY metric;

    CREATE UNIQUE INDEX idx_metric_counts_metric ON metric_counts(metric);
  `);
}

function createBroadRankingCountsTable(db: DatabaseType): void {
  const metrics = RANKING_METRIC_DEFINITIONS.map(({ metric }) => metric);
  const availability = RANKING_METRIC_DEFINITIONS.map(
    ({ field, metric }) => `MAX(${field} IS NOT NULL) AS ${metric}`,
  );
  const availablePerLifter = metrics.map((metric) => `MAX(${metric}) AS ${metric}`);
  const counts = metrics.map((metric) => `SUM(${metric}) AS ${metric}`);

  db.exec(`
    CREATE TEMP TABLE broad_ranking_lifter_flags AS
    SELECT lifter_id, tested, COALESCE(LOWER(lifter_country), '') AS country, ${availability.join(", ")}
    FROM entries
    GROUP BY lifter_id, tested, country;

    CREATE TABLE broad_ranking_counts AS
    WITH subsets AS (
      SELECT tested, country, ${metrics.join(", ")}
      FROM broad_ranking_lifter_flags WHERE country <> ''
      UNION ALL
      SELECT tested, '', ${availablePerLifter.join(", ")}
      FROM broad_ranking_lifter_flags GROUP BY tested, lifter_id
      UNION ALL
      SELECT -1, country, ${availablePerLifter.join(", ")}
      FROM broad_ranking_lifter_flags WHERE country <> '' GROUP BY country, lifter_id
    )
    SELECT tested, country, ${counts.join(", ")}
    FROM subsets GROUP BY tested, country;

    CREATE UNIQUE INDEX idx_broad_ranking_counts ON broad_ranking_counts(tested, country);
    DROP TABLE broad_ranking_lifter_flags;
  `);
}

function createRankingFilterBestsTable(db: DatabaseType): void {
  db.exec(`
    CREATE TABLE ranking_filter_bests (
      metric TEXT NOT NULL,
      equipment_key TEXT NOT NULL,
      sex_key TEXT NOT NULL,
      weight_class_kg REAL,
      weight_class_over INTEGER,
      age_class TEXT,
      entry_id INTEGER NOT NULL,
      rank INTEGER NOT NULL
    );
  `);

  const metric = rankingMetricDefinition(PRECOMPUTED_RANKING_METRIC);
  insertRankingFilterBests(db, metric);

  db.exec(`
    CREATE UNIQUE INDEX idx_ranking_filter_bests_lookup
      ON ranking_filter_bests(metric, equipment_key, sex_key, weight_class_kg, weight_class_over, age_class, rank);
  `);
}

function rankingMetricDefinition(metric: string): RankingMetricDefinition {
  for (const definition of RANKING_METRIC_DEFINITIONS) {
    if (definition.metric === metric) return definition;
  }
  throw new Error(`Unknown ranking metric: ${metric}`);
}

function insertRankingFilterBests(db: DatabaseType, metric: RankingMetricDefinition): void {
  const bindings: string[] = [];
  const equipmentSelects: string[] = [];
  for (const equipment of RANKING_EQUIPMENT_DEFINITIONS) {
    equipmentSelects.push(rankingEquipmentSelect(equipment));
    bindings.push(equipment.key, ...equipment.equipment);
  }

  // The best entry for an exact combination can also compete in broader filters.
  db.prepare(`
    INSERT INTO ranking_filter_bests (
      metric, equipment_key, sex_key, weight_class_kg, weight_class_over, age_class, entry_id, rank
    )
    WITH ordered_entries AS MATERIALIZED (
      SELECT
        id AS entry_id, lifter_id, equipment, sex, weight_class_kg, weight_class_over, age_class,
        ROW_NUMBER() OVER (ORDER BY ${metric.field} DESC, id ASC) AS entry_order
      FROM entries
      WHERE ${metric.field} IS NOT NULL
    ), finest_bests AS MATERIALIZED (
      SELECT equipment, sex, weight_class_kg, weight_class_over, age_class, lifter_id,
        MIN(entry_order) AS entry_order
      FROM ordered_entries
      GROUP BY equipment, sex, weight_class_kg, weight_class_over, age_class, lifter_id
    ), equipment_entries AS (
      ${equipmentSelects.join("\nUNION ALL\n")}
    ),
    candidates AS (
      SELECT
        equipment_key,
        'all' AS sex_key,
        NULL AS weight_class_kg,
        NULL AS weight_class_over,
        NULL AS age_class,
        lifter_id,
        entry_order
      FROM equipment_entries
      UNION ALL
      SELECT
        equipment_key,
        CASE sex WHEN 'M' THEN 'men' ELSE 'women' END AS sex_key,
        NULL AS weight_class_kg,
        NULL AS weight_class_over,
        NULL AS age_class,
        lifter_id,
        entry_order
      FROM equipment_entries
      WHERE sex IN ('M', 'F')
      UNION ALL
      SELECT
        equipment_key,
        'all' AS sex_key,
        weight_class_kg,
        weight_class_over,
        NULL AS age_class,
        lifter_id,
        entry_order
      FROM equipment_entries
      WHERE weight_class_kg IS NOT NULL
      UNION ALL
      SELECT
        equipment_key,
        CASE sex WHEN 'M' THEN 'men' ELSE 'women' END AS sex_key,
        weight_class_kg,
        weight_class_over,
        NULL AS age_class,
        lifter_id,
        entry_order
      FROM equipment_entries
      WHERE sex IN ('M', 'F')
        AND weight_class_kg IS NOT NULL
      UNION ALL
      SELECT
        equipment_key,
        'all' AS sex_key,
        NULL AS weight_class_kg,
        NULL AS weight_class_over,
        age_class,
        lifter_id,
        entry_order
      FROM equipment_entries
      WHERE age_class IS NOT NULL
      UNION ALL
      SELECT
        equipment_key,
        CASE sex WHEN 'M' THEN 'men' ELSE 'women' END AS sex_key,
        NULL AS weight_class_kg,
        NULL AS weight_class_over,
        age_class,
        lifter_id,
        entry_order
      FROM equipment_entries
      WHERE sex IN ('M', 'F')
        AND age_class IS NOT NULL
    ),
    best AS (
      SELECT
        equipment_key,
        sex_key,
        weight_class_kg,
        weight_class_over,
        age_class,
        MIN(entry_order) AS entry_order
      FROM candidates
      GROUP BY equipment_key, sex_key, weight_class_kg, weight_class_over, age_class, lifter_id
    ),
    ranked AS (
      SELECT
        equipment_key,
        sex_key,
        weight_class_kg,
        weight_class_over,
        age_class,
        entry_order,
        ROW_NUMBER() OVER (
          PARTITION BY equipment_key, sex_key, weight_class_kg, weight_class_over, age_class
          ORDER BY entry_order
        ) AS rank
      FROM best
    )
    SELECT ?, ranked.equipment_key, ranked.sex_key, ranked.weight_class_kg,
      ranked.weight_class_over, ranked.age_class, ordered_entries.entry_id, ranked.rank
    FROM ranked JOIN ordered_entries USING (entry_order)
  `).run(...bindings, metric.metric);
}

function rankingEquipmentSelect(equipment: RankingEquipmentDefinition): string {
  const equipmentPlaceholders = equipment.equipment.map(() => "?").join(", ");
  return `
    SELECT
      ? AS equipment_key,
      lifter_id,
      sex,
      weight_class_kg,
      weight_class_over,
      age_class,
      entry_order
    FROM finest_bests
    WHERE equipment IN (${equipmentPlaceholders})
  `;
}

function createRecordsTable(db: DatabaseType): void {
  db.exec(`
    CREATE TABLE records (
      category TEXT NOT NULL,
      sex TEXT NOT NULL,
      equipment_group TEXT NOT NULL,
      age_class TEXT,
      weight_class_kg REAL NOT NULL,
      weight_class_over INTEGER NOT NULL,
      rank INTEGER NOT NULL,
      entry_id INTEGER NOT NULL,
      lift_value REAL NOT NULL
    );
  `);

  insertRecords(db);

  db.exec(
    "CREATE INDEX idx_records_filter ON records(category, sex, equipment_group, age_class, weight_class_kg, weight_class_over)",
  );
}

function insertRecords(db: DatabaseType): void {
  const categoriesByEvent = new Map<Entry["event"], RecordCategoryDefinition[]>();
  for (const category of RECORD_CATEGORY_DEFINITIONS) {
    for (const event of category.events) {
      const categories = categoriesByEvent.get(event);
      if (categories == null) categoriesByEvent.set(event, [category]);
      else categories.push(category);
    }
  }

  const equipmentGroups = new Map<Equipment, EquipmentGroup>();
  const testedGroups: EquipmentGroup[] = [];
  for (const group of EQUIPMENT_GROUP_DEFINITIONS) {
    if (group.testedOnly) testedGroups.push(group.name);
    else if (group.equipment != null) equipmentGroups.set(group.equipment, group.name);
  }

  const sexPlaceholders = RECORD_SEXES.map(() => "?").join(", ");
  // One pass keeps only the top three in each partition. Entry ID order breaks ties.
  const entries = db.prepare<Sex[], RecordSourceRow>(`
    SELECT id, sex, equipment, event, tested, age_class, weight_class_kg, weight_class_over,
      best3_squat_kg, best3_bench_kg, best3_deadlift_kg, total_kg
    FROM entries
    WHERE sex IN (${sexPlaceholders}) AND weight_class_kg IS NOT NULL
    ORDER BY id
  `);
  const partitions = new Map<string, RecordPartition>();
  for (const entry of entries.iterate(...RECORD_SEXES)) {
    const categories = categoriesByEvent.get(entry.event);
    if (categories == null) continue;
    const group = equipmentGroups.get(entry.equipment);
    if (group != null) collectRecords(partitions, entry, group, categories);
    if (entry.tested === 1) {
      for (const testedGroup of testedGroups)
        collectRecords(partitions, entry, testedGroup, categories);
    }
  }

  const insert = db.prepare(`
    INSERT INTO records (
      category, sex, equipment_group, age_class, weight_class_kg, weight_class_over, rank, entry_id, lift_value
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.transaction(() => {
    for (const partition of partitions.values()) {
      for (const [category, candidates] of partition.rankings) {
        let rank = 1;
        for (const candidate of candidates) {
          insert.run(
            category,
            partition.sex,
            partition.equipmentGroup,
            partition.ageClass,
            partition.weightClassKg,
            partition.weightClassOver,
            rank++,
            candidate.entryId,
            candidate.value,
          );
        }
      }
    }
  })();
}

function collectRecords(
  partitions: Map<string, RecordPartition>,
  entry: RecordSourceRow,
  group: EquipmentGroup,
  categories: RecordCategoryDefinition[],
): void {
  collectRecordPartition(partitions, entry, group, categories, null);
  if (entry.age_class != null)
    collectRecordPartition(partitions, entry, group, categories, entry.age_class);
}

function collectRecordPartition(
  partitions: Map<string, RecordPartition>,
  entry: RecordSourceRow,
  equipmentGroup: EquipmentGroup,
  categories: RecordCategoryDefinition[],
  ageClass: string | null,
): void {
  const key = `${entry.sex}:${equipmentGroup}:${entry.weight_class_kg}:${entry.weight_class_over}:${ageClass == null ? "" : `age:${ageClass}`}`;
  let partition = partitions.get(key);
  if (partition == null) {
    partition = {
      sex: entry.sex,
      equipmentGroup,
      ageClass,
      weightClassKg: entry.weight_class_kg,
      weightClassOver: entry.weight_class_over,
      rankings: new Map(),
    };
    partitions.set(key, partition);
  }

  for (const { key: category, field } of categories) {
    const value = entry[field];
    if (value == null || value <= 0) continue;
    let ranked = partition.rankings.get(category);
    if (ranked == null) {
      ranked = [];
      partition.rankings.set(category, ranked);
    }
    const last = ranked[2];
    if (last != null && value <= last.value) continue;
    const index = ranked.findIndex((candidate) => value > candidate.value);
    if (index === -1) ranked.push({ entryId: entry.id, value });
    else ranked.splice(index, 0, { entryId: entry.id, value });
    if (ranked.length > 3) ranked.pop();
  }
}

export function countRows(db: DatabaseType, table: CountableTable): number {
  const row = db.prepare<[], CountRow>(`SELECT COUNT(*) AS count FROM ${table}`).get();
  if (row == null) {
    throw new Error(`Could not count rows in ${table}`);
  }
  return row.count;
}
