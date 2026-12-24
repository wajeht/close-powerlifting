import { z } from "zod";

import packageJson from "../package.json" with { type: "json" };
import { DATABASE_FILE } from "./data/database-files.ts";

export const version = packageJson.version;
export const pagination = { defaultPerPage: 100, maxPerPage: 500 } as const;

export const serverConfig = z.object({
  APP_PORT: z.coerce.number().int().min(1).max(65535).default(80),
  APP_ENV: z.enum(["production", "development", "testing", "local"]).default("development"),
  // Accepts a bare host or a full URL. Pages add the scheme themselves.
  APP_DOMAIN: z
    .string()
    .trim()
    .transform((domain) => domain.replace(/^https?:\/\//i, "").replace(/\/+$/, ""))
    .pipe(z.string().min(1))
    .default("localhost"),
  DATABASE_FILE: z.string().trim().min(1).default(DATABASE_FILE),
});

export type ServerConfig = z.infer<typeof serverConfig>;
