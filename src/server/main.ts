import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { html } from "hono/html";
import { sql } from "./db.js";
import { jsonKeepAlive } from "./keepalive.js";

const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));

const app = new Hono();
let ready = false;

// For Fly's health check: no database or TMS call.
app.get("/healthz", (c) => (ready ? c.text("ok") : c.text("starting", 503)));

app.get("/", async (c) => {
  let db = "not configured (no DATABASE_URL)";
  if (sql) {
    try {
      const [row] = await sql`select now()::text as now, current_setting('server_version') as version`;
      db = `connected: Postgres ${row?.version}, database time ${row?.now}`;
    } catch (e) {
      log("db_error", { code: (e as { code?: string }).code ?? "unknown" });
      db = "error (see logs)";
    }
  }
  return c.html(
    html`<!doctype html>
      <html lang="en">
        <head><meta charset="utf-8" /><title>Dellivery NDR Rescue</title></head>
        <body><h1>Dellivery NDR Rescue</h1><p>Database: ${db}</p></body>
      </html>`,
  );
});

// TEMPORARY, Gate 0 only: measures what Fly's proxy does to a request that stays silent. Remove after.
app.get("/slow", (c) => {
  const seconds = Math.min(Number(c.req.query("s") ?? 55) || 0, 120);
  const work = new Promise((resolve) => setTimeout(() => resolve({ slept_s: seconds }), seconds * 1000));
  return c.req.query("keepalive") === "1" ? jsonKeepAlive(work) : work.then((v) => c.json(v as object));
});

const server = serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8080) }, (info) => {
  ready = true;
  log("listening", { port: info.port });
});

// Fly sends SIGTERM and waits kill_timeout (90 s): stop taking requests, let running ones finish, then exit.
process.on("SIGTERM", () => {
  ready = false;
  log("sigterm");
  setTimeout(() => process.exit(1), 85_000).unref();
  server.close(async () => {
    await sql?.end({ timeout: 5 });
    process.exit(0);
  });
});
