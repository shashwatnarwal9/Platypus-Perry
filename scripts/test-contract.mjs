// npm run test:contract [-- --live]: the TMS contract suite against the mock, or against the live sandbox.
// A wrapper because vitest refuses unknown flags such as --live.
import { spawnSync } from "node:child_process";

const live = process.argv.includes("--live");
const run = spawnSync("npx vitest run test/contract", { stdio: "inherit", shell: true, env: { ...process.env, ...(live ? { TMS_LIVE: "1" } : {}) } });
process.exit(run.status ?? 1);
