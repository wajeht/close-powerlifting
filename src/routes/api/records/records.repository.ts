import type { Snapshot } from "../../../data/database.ts";
import type { EquipmentGroup, RecordCategory, Sex } from "../../../data/types.ts";

export interface RecordsFilter {
  equipmentGroup?: EquipmentGroup;
  sex?: Sex;
  weightClassKg?: number;
  weightClassOver?: boolean;
  ageClass: string | null;
}

export interface RecordRow {
  category: RecordCategory;
  sex: Sex;
  equipment_group: EquipmentGroup;
  weight_class_kg: number;
  weight_class_over: number;
  rank: number;
  lift_value: number;
  username: string;
  name: string;
  federation: string;
  meet_path: string;
  meet_name: string;
  date: string;
}

export function createRecordsRepository({ client }: Pick<Snapshot, "client">) {
  return {
    list(filter: RecordsFilter) {
      const { where, values } = recordConditions(filter);
      return client
        .query<RecordRow, Array<string | number>>(
          `SELECT r.category, r.sex, r.equipment_group, r.weight_class_kg, r.weight_class_over,
             r.rank, r.lift_value, l.username, l.name,
             m.federation, m.path AS meet_path, m.meet_name, m.date
           FROM records AS r
           INNER JOIN entries AS e ON e.id = r.entry_id
           INNER JOIN lifters AS l ON l.id = e.lifter_id
           INNER JOIN meets AS m ON m.id = e.meet_id
           WHERE ${where}
           ORDER BY r.category, r.sex, r.equipment_group,
             r.weight_class_kg, r.weight_class_over, r.rank`,
        )
        .all(...values);
    },
  };
}

function recordConditions(filter: RecordsFilter) {
  const conditions: string[] = [];
  const values: Array<string | number> = [];
  if (filter.equipmentGroup != null) {
    conditions.push("r.equipment_group = ?");
    values.push(filter.equipmentGroup);
  }
  if (filter.sex != null) {
    conditions.push("r.sex = ?");
    values.push(filter.sex);
  }
  if (filter.weightClassKg != null) {
    conditions.push("r.weight_class_kg = ?", "r.weight_class_over = ?");
    values.push(filter.weightClassKg, filter.weightClassOver ? 1 : 0);
  }
  if (filter.ageClass == null) {
    conditions.push("r.age_class IS NULL");
  } else {
    conditions.push("r.age_class = ?");
    values.push(filter.ageClass);
  }
  return { where: conditions.join(" AND "), values };
}
