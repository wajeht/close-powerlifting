import { RECORD_CATEGORY_DEFINITIONS } from "../../../data/leaderboard-definitions.ts";
import type { EquipmentGroup, Sex } from "../../../data/types.ts";
import { parseWeightClass } from "../../../data/weight-class.ts";
import type { createRecordsRepository, RecordRow, RecordsFilter } from "./records.repository.ts";

export const EQUIPMENT_GROUP_BY_QUERY: Record<string, EquipmentGroup> = {
  raw: "raw",
  wraps: "wraps",
  single: "single",
  multi: "multi",
  unlimited: "unlimited",
  "all-tested": "all-tested",
};

export const SEX_BY_QUERY: Record<string, Sex> = {
  men: "M",
  women: "F",
  M: "M",
  F: "F",
};

export function createRecordsService({
  repository,
}: {
  repository: ReturnType<typeof createRecordsRepository>;
}) {
  function groupRecords(filter: RecordsFilter) {
    const byCategoryAndGroup = new Map<string, RecordRow[]>();
    for (const row of repository.list(filter)) {
      const key = `${row.category}::${row.sex}::${row.equipment_group}`;
      const list = byCategoryAndGroup.get(key);
      if (list == null) byCategoryAndGroup.set(key, [row]);
      else list.push(row);
    }

    return {
      filters: {
        equipment_group: filter.equipmentGroup ?? null,
        sex: filter.sex ?? null,
        weight_class_kg: filter.weightClassKg ?? null,
        weight_class_over: filter.weightClassKg == null ? null : (filter.weightClassOver ?? false),
        age_class: filter.ageClass,
      },
      categories: RECORD_CATEGORY_DEFINITIONS.map((category) => ({
        key: category.key,
        title: category.title,
        sections: Array.from(byCategoryAndGroup.entries())
          .filter(([k]) => k.startsWith(`${category.key}::`))
          .map(([k, records]) => {
            const [, sex, equipmentGroup] = k.split("::");
            return {
              sex,
              equipment_group: equipmentGroup,
              records: records.map(formatRecord),
            };
          }),
      })),
    };
  }

  function resolveSexOrWeightClass(
    value: string,
  ): { kind: "sex"; value: Sex } | { kind: "weightClass"; value: number; over: boolean } | null {
    const sex = SEX_BY_QUERY[value];
    if (sex != null) return { kind: "sex", value: sex };
    const weightClass = parseWeightClass(value);
    if (weightClass != null)
      return { kind: "weightClass", value: weightClass.kilograms, over: weightClass.over };
    return null;
  }

  return { groupRecords, resolveSexOrWeightClass };
}

function formatRecord(row: RecordRow) {
  return {
    weight_class_kg: row.weight_class_kg,
    weight_class_over: row.weight_class_over === 1,
    rank: row.rank,
    lift_value: row.lift_value,
    username: row.username,
    name: row.name,
    federation: row.federation,
    meet_path: row.meet_path,
    meet_name: row.meet_name,
    date: row.date,
  };
}
