import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

// Postgres in production, PGlite in tests: services take a Db so either works.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

// Fly's Developer Postgres allows 20 connections: 6 per process (plus one LISTEN later) keeps two Machines under it.
// idle_timeout 0 keeps connections open so the database doesn't pause; connect_timeout 30 covers its 8-15 s wake-up.
export const sql = process.env.DATABASE_URL
  ? postgres(process.env.DATABASE_URL, { max: 6, idle_timeout: 0, connect_timeout: 30 })
  : null;
export const db: Db | null = sql ? drizzle(sql, { schema }) : null;
