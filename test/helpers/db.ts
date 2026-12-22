// A migrated database per test file. PGlite by default (section 14.4: fast database tests). With TEST_DATABASE_URL,
// a fresh database on a real Postgres instead, which the lock and concurrency tests (T08, T11) need to mean anything.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { migrate as migratePg } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import type { Listen } from "../../src/server/console.js";
import type { Db } from "../../src/server/db.js";
import * as schema from "../../src/server/schema.js";

process.env.APP_ENCRYPTION_KEY ??= "test-only-secret-0123456789abcdef0123456789";
const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
export const REAL_POSTGRES = Boolean(process.env.TEST_DATABASE_URL);

// `second()` is another app process: its own connections to the same database. `listen` hears the console channel.
export async function testDb(): Promise<{ db: Db; second(): Db; listen: Listen; close(): Promise<void> }> {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) {
    const client = new PGlite();
    const db = drizzlePglite(client, { schema });
    await migratePglite(db, { migrationsFolder });
    return { db, second: () => db, listen: (onId) => client.listen("console", onId), close: () => client.close() };
  }
  const name = `t_${randomBytes(6).toString("hex")}`;
  const root = postgres(admin, { max: 1 });
  await root.unsafe(`create database ${name}`);
  const url = new URL(admin);
  url.pathname = `/${name}`;
  const clients = [postgres(url.toString(), { max: 6 })];
  const db = drizzlePg(clients[0] as postgres.Sql, { schema });
  await migratePg(db, { migrationsFolder });
  return {
    db,
    listen: async (onId) => (await (clients[0] as postgres.Sql).listen("console", onId)).unlisten,
    second: () => {
      const c = postgres(url.toString(), { max: 6 });
      clients.push(c);
      return drizzlePg(c, { schema });
    },
    close: async () => {
      await Promise.all(clients.map((c) => c.end()));
      await root.unsafe(`drop database ${name}`);
      await root.end();
    },
  };
}
