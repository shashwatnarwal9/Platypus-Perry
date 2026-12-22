// Downloads the Dellivery pilot pack into git-ignored data/ and unzips it into data/pack/.
// The pack holds customer names and phone numbers: never commit data/.
import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const PACK_URL = "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797841775583-dellivery_pack_v1.1.zip";
const dataDir = join(import.meta.dirname, "..", "data");
const zipPath = join(dataDir, "pack.zip");
const outDir = join(dataDir, "pack");

mkdirSync(outDir, { recursive: true });
const res = await fetch(PACK_URL);
if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));

// bsdtar reads zip files on Windows and macOS. Linux has unzip. Git Bash's GNU tar cannot, so name System32's.
const [cmd, args] =
  process.platform === "win32"
    ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", zipPath, "-C", outDir]]
    : process.platform === "darwin"
      ? ["tar", ["-xf", zipPath, "-C", outDir]]
      : ["unzip", ["-oq", zipPath, "-d", outDir]];
const run = spawnSync(cmd, args, { stdio: "inherit" });
if (run.status !== 0) process.exit(run.status ?? 1);
console.log(`pack extracted to ${outDir}`);
