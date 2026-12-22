import postgres from "postgres";

// Fly's Developer Postgres allows 20 connections: 6 per process (plus one LISTEN later) keeps two Machines under it.
// idle_timeout 0 keeps connections open so the database doesn't pause; connect_timeout 30 covers its 8-15 s wake-up.
export const sql = process.env.DATABASE_URL
  ? postgres(process.env.DATABASE_URL, { max: 6, idle_timeout: 0, connect_timeout: 30 })
  : null;
