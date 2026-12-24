import path from "path";

export const DATABASE_FILE_NAME = "close-powerlifting.sqlite";
export const DATABASE_SCHEMA_VERSION = 4;
export const DATABASE_FILE = path.join("src", "data", "snapshot", DATABASE_FILE_NAME);
