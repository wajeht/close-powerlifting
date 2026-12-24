import { Database } from "bun:sqlite";
import { vi } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { serverConfig, type ServerConfig } from "../config.ts";
import { createContext, type AppContext } from "../context.ts";
import type { SnapshotMetadata } from "../data/database.ts";
import { DATABASE_SCHEMA_VERSION } from "../data/database-files.ts";
import { countRows, createDerivedTables } from "../data/materialized-tables.ts";
import { nameToSlug, usernameFor } from "../data/csv-normalization.ts";
import type { Entry, Lifter, Meet } from "../data/types.ts";

interface FixtureData {
  lifters: Lifter[];
  meets: Meet[];
  entries: Entry[];
  sourceLastModified: string | null;
  builtAt: string;
}

// Snapshots are read-only, so tests share one database file per fixture.
const directory = mkdtempSync(join(tmpdir(), "close-powerlifting-"));
const databaseFiles = new Map<string, string>();
const contexts = new Set<AppContext>();

export function closeTestContexts(): void {
  for (const context of contexts) context.close();
  contexts.clear();
}

export function removeFixtures(): void {
  rmSync(directory, { recursive: true, force: true });
}

export function createTestLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), box: vi.fn(), setLevel: vi.fn() };
}

function makeFixtureData(): FixtureData {
  const lifters: Lifter[] = [
    { username: "edcoan", name: "Ed Coan" },
    { username: "johnsmith1", name: "John Smith #1" },
    { username: "marisrazmanis", name: "Māris Rāzmanis" },
    { username: "kristyhawkins", name: "Kristy Hawkins" },
    { username: "ruthrabbitt", name: "Ruth Rabbitt" },
    { username: usernameFor("山田太郎"), name: "山田太郎" },
    { username: "failedlifter", name: "Failed Lifter" },
  ];

  const meets: Meet[] = [
    {
      path: "wrpf/2024-05-12/wrpfamericanpro",
      federation: "WRPF",
      parentFederation: null,
      date: "2024-05-12",
      meetName: "WRPF AMERICAN PRO",
      meetCountry: "USA",
      meetState: "CA",
      meetTown: null,
      ruleset: null,
      sanctioned: true,
    },
    {
      path: "usapl/2024-09-01/rawpro",
      federation: "USAPL",
      parentFederation: "IPF",
      date: "2024-09-01",
      meetName: "Raw Pro",
      meetCountry: "USA",
      meetState: "TX",
      meetTown: "Austin",
      ruleset: null,
      sanctioned: true,
    },
    {
      path: "ipf/2023-11-15/worldchampionships",
      federation: "IPF",
      parentFederation: null,
      date: "2023-11-15",
      meetName: "World Championships",
      meetCountry: "Sweden",
      meetState: null,
      meetTown: "Stockholm",
      ruleset: null,
      sanctioned: true,
    },
  ];

  const entries: Entry[] = [
    makeEntry({
      lifterId: 0,
      meetId: 0,
      sex: "M",
      event: "SBD",
      equipment: "Raw",
      bodyweightKg: 99.5,
      lifterCountry: "USA",
      weightClassKg: 100,
      best3SquatKg: 410,
      best3BenchKg: 270,
      best3DeadliftKg: 400,
      totalKg: 1080,
      placeRank: 1,
      age: 32,
      ageClass: "24-34",
      dots: 700.0,
      wilks: 680.0,
    }),
    makeEntry({
      lifterId: 0,
      meetId: 1,
      sex: "M",
      event: "SBD",
      equipment: "Raw",
      bodyweightKg: 100,
      lifterCountry: "Canada",
      tested: true,
      weightClassKg: 100,
      best3SquatKg: 400,
      best3BenchKg: 260,
      best3DeadliftKg: 395,
      totalKg: 1055,
      placeRank: 2,
      age: 33,
      ageClass: "24-34",
      dots: 685.0,
      wilks: 670.0,
    }),
    makeEntry({
      lifterId: 1,
      meetId: 0,
      sex: "M",
      event: "SBD",
      equipment: "Single-ply",
      bodyweightKg: 90,
      lifterCountry: "USA",
      weightClassKg: 90,
      best3SquatKg: 360,
      best3BenchKg: 250,
      best3DeadliftKg: 360,
      totalKg: 970,
      placeRank: 1,
      age: 42,
      ageClass: "40-44",
      dots: 640.0,
      wilks: 625.0,
    }),
    makeEntry({
      lifterId: 2,
      meetId: 2,
      sex: "M",
      event: "SBD",
      equipment: "Raw",
      bodyweightKg: 92,
      lifterCountry: "Latvia",
      weightClassKg: 93,
      best3SquatKg: 365,
      best3BenchKg: 220,
      best3DeadliftKg: 380,
      totalKg: 965,
      placeRank: 1,
      age: 31,
      ageClass: "24-34",
      dots: 632.5,
      wilks: 615.0,
    }),
    makeEntry({
      lifterId: 3,
      meetId: 1,
      sex: "F",
      event: "SBD",
      equipment: "Raw",
      bodyweightKg: 74.5,
      lifterCountry: "USA",
      weightClassKg: 75,
      best3SquatKg: 232.5,
      best3BenchKg: 130,
      best3DeadliftKg: 245,
      totalKg: 607.5,
      placeRank: 1,
      age: 38,
      ageClass: "35-39",
      dots: 612.3,
      wilks: 600.0,
    }),
    makeEntry({
      lifterId: 4,
      meetId: 2,
      sex: "F",
      event: "SBD",
      equipment: "Raw",
      bodyweightKg: 60,
      lifterCountry: "USA",
      weightClassKg: 60,
      tested: true,
      best3SquatKg: 200,
      best3BenchKg: 110,
      best3DeadliftKg: 220,
      totalKg: 530,
      placeRank: 1,
      age: 44,
      ageClass: "40-44",
      dots: 590.0,
      wilks: 575.0,
    }),
    makeEntry({
      lifterId: 5,
      meetId: 0,
      sex: "F",
      age: 30,
      ageClass: "24-34",
      bodyweightKg: 83,
      weightClassKg: 84,
      best3SquatKg: 170,
      best3BenchKg: 110,
      best3DeadliftKg: 220,
      totalKg: 500,
      dots: 480,
      wilks: 470,
      placeRank: 1,
    }),
    makeEntry({
      lifterId: 5,
      meetId: 1,
      sex: "F",
      age: 30,
      ageClass: "24-34",
      bodyweightKg: 87,
      weightClassKg: 84,
      weightClassOver: true,
      best3SquatKg: 180,
      best3BenchKg: 115,
      best3DeadliftKg: 235,
      totalKg: 530,
      dots: 490,
      wilks: 480,
      placeRank: 1,
    }),
    makeEntry({
      lifterId: 6,
      meetId: 0,
      sex: "F",
      age: 30,
      ageClass: "24-34",
      bodyweightKg: 69,
      weightClassKg: 70,
      squat1Kg: -100,
      bench1Kg: -60,
      deadlift1Kg: -120,
      best3SquatKg: -100,
      best3BenchKg: -60,
      best3DeadliftKg: -120,
      placeStatus: "DQ",
    }),
  ];

  return {
    lifters,
    meets,
    entries,
    sourceLastModified: "Mon, 01 Jan 2024 00:00:00 GMT",
    builtAt: "2024-01-01T00:00:00.000Z",
  };
}

export function createTestContext(config: Partial<ServerConfig> = {}): AppContext {
  return createFixtureContext("default", makeFixtureData, config);
}

export function createBroadRankingTestContext(): AppContext {
  return createFixtureContext("broad-ranking", makeBroadRankingFixtureData);
}

export function createWeightClassTestContext(): AppContext {
  return createFixtureContext("weight-class", makeWeightClassFixtureData);
}

function makeBroadRankingFixtureData(): FixtureData {
  const data = makeFixtureData();
  const tiedEntry = {
    lifterId: 0,
    meetId: 2,
    lifterCountry: "Canada",
    tested: true,
    dots: 685,
    totalKg: 1055,
  };
  data.entries.push(
    makeEntry(tiedEntry),
    makeEntry({ ...tiedEntry, tested: false, dots: 800, totalKg: 1200 }),
    makeEntry({ ...tiedEntry, lifterCountry: "USA", dots: 800, totalKg: 1200 }),
  );

  for (let index = 0; index < 10_000; index++) {
    const lifterId = data.lifters.length;
    data.lifters.push({ username: `broad-lifter-${index}`, name: `Broad Lifter ${index}` });
    data.entries.push(
      makeEntry({
        ...tiedEntry,
        lifterId,
        dots: index < 2 ? tiedEntry.dots : 100,
        totalKg: index < 2 ? tiedEntry.totalKg : 100,
      }),
    );
  }

  return data;
}

function makeWeightClassFixtureData(): FixtureData {
  const data = makeFixtureData();
  const entries: Entry[] = [];
  for (const entry of data.entries) {
    entries.push({
      ...entry,
      weightClassKg: entry.sex === "M" ? 100 : entry.weightClassKg,
      weightClassOver:
        entry.sex === "M"
          ? (entry.lifterId === 0 && entry.meetId === 1) || entry.lifterId === 2
          : entry.weightClassOver,
    });
  }
  return { ...data, entries };
}

function createFixtureContext(
  name: string,
  makeData: () => FixtureData,
  config: Partial<ServerConfig> = {},
): AppContext {
  let databaseFile = databaseFiles.get(name);
  if (databaseFile == null) {
    databaseFile = join(directory, `${name}.sqlite`);
    writeFixtureDatabase(databaseFile, makeData());
    databaseFiles.set(name, databaseFile);
  }
  const context = createContext({
    config: serverConfig.parse({ APP_ENV: "testing", DATABASE_FILE: databaseFile, ...config }),
    logger: createTestLogger(),
  });
  contexts.add(context);
  return context;
}

function writeFixtureDatabase(databaseFile: string, data: FixtureData): void {
  const db = new Database(databaseFile);
  try {
    createFixtureSchema(db);
    insertFixtureData(db, data);
  } finally {
    db.close(true);
  }
}

function createFixtureSchema(db: Database): void {
  db.exec(`
    CREATE TABLE metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE lifters (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL
    );

    CREATE TABLE meets (
      id INTEGER PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      federation TEXT NOT NULL,
      federation_slug TEXT NOT NULL,
      parent_federation TEXT,
      parent_federation_slug TEXT,
      date TEXT NOT NULL,
      meet_name TEXT NOT NULL,
      meet_country TEXT,
      meet_state TEXT,
      meet_town TEXT,
      ruleset TEXT,
      sanctioned INTEGER NOT NULL
    );

    CREATE TABLE entries (
      id INTEGER PRIMARY KEY,
      lifter_id INTEGER NOT NULL,
      meet_id INTEGER NOT NULL,
      sex TEXT,
      age REAL,
      age_class TEXT,
      division TEXT,
      lifter_country TEXT,
      lifter_state TEXT,
      event TEXT NOT NULL,
      equipment TEXT NOT NULL,
      tested INTEGER NOT NULL,
      bodyweight_kg REAL,
      weight_class_kg REAL,
      weight_class_over INTEGER NOT NULL CHECK (weight_class_over IN (0, 1)),
      squat1_kg REAL,
      squat2_kg REAL,
      squat3_kg REAL,
      squat4_kg REAL,
      bench1_kg REAL,
      bench2_kg REAL,
      bench3_kg REAL,
      bench4_kg REAL,
      deadlift1_kg REAL,
      deadlift2_kg REAL,
      deadlift3_kg REAL,
      deadlift4_kg REAL,
      best3_squat_kg REAL,
      best3_bench_kg REAL,
      best3_deadlift_kg REAL,
      total_kg REAL,
      place_rank INTEGER,
      place_status TEXT,
      dots REAL,
      wilks REAL,
      glossbrenner REAL,
      goodlift REAL
    );

    CREATE INDEX idx_entries_lifter_id ON entries(lifter_id);
    CREATE INDEX idx_entries_dots ON entries(dots);
    CREATE INDEX idx_entries_total ON entries(total_kg);
  `);
}

function insertFixtureData(db: Database, data: FixtureData): void {
  db.exec("BEGIN");
  try {
    insertLifters(db, data.lifters);
    insertMeets(db, data.meets);
    insertEntries(db, data.entries);
    createDerivedTables(db);

    const metadata: SnapshotMetadata = {
      schemaVersion: DATABASE_SCHEMA_VERSION,
      sourceLastModified: data.sourceLastModified,
      builtAt: data.builtAt,
      lifters: data.lifters.length,
      meets: data.meets.length,
      entries: data.entries.length,
      federations: countRows(db, "federations"),
      records: countRows(db, "records"),
    };
    insertMetadata(db, metadata);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function insertMetadata(db: Database, metadata: SnapshotMetadata): void {
  const insert = db.query("INSERT INTO metadata (key, value) VALUES (?, ?)");
  insert.run("schema_version", String(metadata.schemaVersion));
  insert.run("source_last_modified", metadata.sourceLastModified ?? "");
  insert.run("built_at", metadata.builtAt);
  insert.run("lifters", String(metadata.lifters));
  insert.run("meets", String(metadata.meets));
  insert.run("entries", String(metadata.entries));
  insert.run("federations", String(metadata.federations));
  insert.run("records", String(metadata.records));
}

function insertLifters(db: Database, lifters: Lifter[]): void {
  const insert = db.query("INSERT INTO lifters (id, username, name) VALUES (?, ?, ?)");
  for (let i = 0; i < lifters.length; i++) {
    const lifter = lifters[i]!;
    insert.run(i, lifter.username, lifter.name);
  }
}

function insertMeets(db: Database, meets: Meet[]): void {
  const insert = db.query(`
    INSERT INTO meets (
      id, path, federation, federation_slug, parent_federation, parent_federation_slug,
      date, meet_name, meet_country, meet_state, meet_town, ruleset, sanctioned
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < meets.length; i++) {
    const meet = meets[i]!;
    insert.run(
      i,
      meet.path,
      meet.federation,
      nameToSlug(meet.federation),
      meet.parentFederation,
      meet.parentFederation == null ? null : nameToSlug(meet.parentFederation) || null,
      meet.date,
      meet.meetName,
      meet.meetCountry,
      meet.meetState,
      meet.meetTown,
      meet.ruleset,
      meet.sanctioned ? 1 : 0,
    );
  }
}

function insertEntries(db: Database, entries: Entry[]): void {
  const insert = db.query(`
    INSERT INTO entries (
      id, lifter_id, meet_id, sex, age, age_class, division, lifter_country, lifter_state,
      event, equipment, tested, bodyweight_kg, weight_class_kg, weight_class_over,
      squat1_kg, squat2_kg, squat3_kg, squat4_kg,
      bench1_kg, bench2_kg, bench3_kg, bench4_kg,
      deadlift1_kg, deadlift2_kg, deadlift3_kg, deadlift4_kg,
      best3_squat_kg, best3_bench_kg, best3_deadlift_kg, total_kg,
      place_rank, place_status, dots, wilks, glossbrenner, goodlift
    )
    VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
  `);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    insert.run(
      i,
      entry.lifterId,
      entry.meetId,
      entry.sex,
      entry.age,
      entry.ageClass,
      entry.division,
      entry.lifterCountry,
      entry.lifterState,
      entry.event,
      entry.equipment,
      entry.tested ? 1 : 0,
      entry.bodyweightKg,
      entry.weightClassKg,
      entry.weightClassOver ? 1 : 0,
      entry.squat1Kg,
      entry.squat2Kg,
      entry.squat3Kg,
      entry.squat4Kg,
      entry.bench1Kg,
      entry.bench2Kg,
      entry.bench3Kg,
      entry.bench4Kg,
      entry.deadlift1Kg,
      entry.deadlift2Kg,
      entry.deadlift3Kg,
      entry.deadlift4Kg,
      entry.best3SquatKg,
      entry.best3BenchKg,
      entry.best3DeadliftKg,
      entry.totalKg,
      entry.placeRank,
      entry.placeStatus,
      entry.dots,
      entry.wilks,
      entry.glossbrenner,
      entry.goodlift,
    );
  }
}

function makeEntry(overrides: Partial<Entry> & { lifterId: number; meetId: number }): Entry {
  return {
    sex: null,
    age: null,
    ageClass: null,
    division: null,
    lifterCountry: null,
    lifterState: null,
    event: "SBD",
    equipment: "Raw",
    tested: false,
    bodyweightKg: null,
    weightClassKg: null,
    weightClassOver: false,
    squat1Kg: null,
    squat2Kg: null,
    squat3Kg: null,
    squat4Kg: null,
    bench1Kg: null,
    bench2Kg: null,
    bench3Kg: null,
    bench4Kg: null,
    deadlift1Kg: null,
    deadlift2Kg: null,
    deadlift3Kg: null,
    deadlift4Kg: null,
    best3SquatKg: null,
    best3BenchKg: null,
    best3DeadliftKg: null,
    totalKg: null,
    placeRank: null,
    placeStatus: null,
    dots: null,
    wilks: null,
    glossbrenner: null,
    goodlift: null,
    ...overrides,
  };
}
