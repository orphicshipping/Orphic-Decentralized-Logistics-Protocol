import { SCALE_SCHEMA_SQL } from "./postgres"

/** Bind recovery to the actual, versioned installer, including exact table
 * identities. A historical minimum count cannot prove a current restoration. */
export const SCALE_SCHEMA_TABLES: readonly string[] = Object.freeze(
  [...new Set([...SCALE_SCHEMA_SQL.matchAll(/CREATE TABLE IF NOT EXISTS scale_runtime\.([a-z_][a-z0-9_]*)\s*\(/g)].map(match => match[1]!))].sort(),
)
if (SCALE_SCHEMA_TABLES.length === 0 || SCALE_SCHEMA_TABLES.length > 256) throw new Error("Unbounded or missing recovery schema inventory.")
export const SCALE_SCHEMA_TABLE_COUNT = SCALE_SCHEMA_TABLES.length
