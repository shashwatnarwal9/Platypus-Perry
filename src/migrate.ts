// Fly release command (fly.toml). Phase 0: proves a release Machine reaches Postgres. Phase 1 applies migrations here.
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const sql = postgres(url, { max: 1, connect_timeout: 30 });
const [row] = await sql`select 1 as ok`;
console.log(JSON.stringify({ event: "migrate", ok: row?.ok === 1 }));
await sql.end();
