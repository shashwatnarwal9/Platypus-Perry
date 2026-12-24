// Every path, link and npm script the README, ARCHITECTURE.md and the docs name must exist, so a reader who follows
// one lands somewhere. Git-ignored local files (data/, .env) aren't checked: they don't exist in a fresh clone.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
const files = ["README.md", "ARCHITECTURE.md", ...readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
const scripts = Object.keys(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts);
const REPO_PATH = /^(?:src|test|scripts|docs|drizzle|\.github)\/[\w./-]+$|^(?:fly\.toml|Dockerfile|package\.json|\.env\.example)$/u;

describe.each(files)("%s", (file) => {
  const text = readFileSync(join(root, file), "utf8");

  it("names only paths that exist", () => {
    const named = [...text.matchAll(/`([^`\s]+)`/gu)].map((m) => (m[1] ?? "").replace(/[:#].*$/u, "")).filter((p) => REPO_PATH.test(p));
    // Markdown links and images, and an HTML image's local src (the README sizes its picture that way).
    const linked = [...text.matchAll(/\]\((?!https?:|#|mailto:)([^)\s#]+)|\bsrc="(?!https?:)([^"#]+)"/gu)].map((m) => normalize(join(dirname(file), m[1] ?? m[2] ?? "")).replaceAll("\\", "/"));
    expect([...named, ...linked].filter((p) => !existsSync(join(root, p)))).toEqual([]);
  });

  it("names only npm scripts that exist", () => {
    expect([...text.matchAll(/npm run ([\w:-]+)/gu)].map((m) => m[1] ?? "").filter((s) => !scripts.includes(s))).toEqual([]);
  });
});
