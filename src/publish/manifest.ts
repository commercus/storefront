import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ManifestEntry, ManifestViolation } from "./api.js";

/** The limits and rules Commercus checks a manifest against; checked here first, to fail early. */
export const LIMITS = {
  files: 10_000,
  fileBytes: 25 * 1024 * 1024,
  totalBytes: 250 * 1024 * 1024,
  pathBytes: 512,
  depth: 16,
} as const;

/** The extensions Commercus serves, with the Content-Type it gives them. */
export const EXTENSIONS = [
  "html", "css", "js", "mjs", "json", "map", "webmanifest", "xml", "txt", "svg",
  "png", "jpg", "jpeg", "webp", "avif", "gif", "ico", "woff", "woff2", "pdf",
] as const;

const allowed = new Set<string>(EXTENSIONS);

/** A file of the build: its manifest entry and where it is on disk. */
export interface BuildFile extends ManifestEntry {
  file: string;
}

/** Every file below `dir`, sorted by path, with its sha256 and size. Follows symbolic links. */
export async function scan(dir: string): Promise<BuildFile[]> {
  const files: BuildFile[] = [];
  async function walk(abs: string, rel: string): Promise<void> {
    for (const entry of await readdir(abs, { withFileTypes: true })) {
      const file = join(abs, entry.name);
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      const kind = entry.isSymbolicLink() ? await stat(file) : entry;
      if (kind.isDirectory()) await walk(file, path);
      else if (kind.isFile()) files.push({ file, path, ...(await digest(file)) });
    }
  }
  await walk(dir, "");
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

async function digest(file: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
    size += (chunk as Buffer).length;
  }
  return { sha256: hash.digest("hex"), size };
}

// Control characters, C0 and C1, and DEL.
// eslint-disable-next-line no-control-regex
const control = /[\u0000-\u001f\u007f-\u009f]/;

/** The rules of the manifest that `manifest` breaks; empty when Commercus should accept it. */
export function check(manifest: ManifestEntry[]): ManifestViolation[] {
  const violations: ManifestViolation[] = [];
  const add = (problem: string, path?: string) => violations.push(path === undefined ? { problem } : { path, problem });

  if (manifest.length > LIMITS.files) add(`${manifest.length} files, more than ${LIMITS.files}`);
  const total = manifest.reduce((sum, e) => sum + e.size, 0);
  if (total > LIMITS.totalBytes) add(`${total} bytes in all, more than ${mb(LIMITS.totalBytes)}`);
  if (!manifest.some((e) => e.path === "index.html")) add("no index.html at the root");

  const seen = new Set<string>();
  for (const { path, size } of manifest) {
    if (seen.has(path)) add("listed twice", path);
    seen.add(path);
    if (size > LIMITS.fileBytes) add(`${size} bytes, more than ${mb(LIMITS.fileBytes)}`, path);
    const problem = pathProblem(path);
    if (problem) add(problem, path);
  }
  return violations;
}

function pathProblem(path: string): string | undefined {
  if (path.normalize("NFC") !== path) return "not in Unicode NFC";
  if (Buffer.byteLength(path) > LIMITS.pathBytes) return `longer than ${LIMITS.pathBytes} bytes`;
  if (path.startsWith("/")) return "not relative";
  if (control.test(path)) return "a control character";
  for (const c of ["\\", "%", "?", "#"]) if (path.includes(c)) return `a "${c}"`;
  const segments = path.split("/");
  if (segments.length > LIMITS.depth) return `deeper than ${LIMITS.depth} levels`;
  if (segments.some((s) => s === "")) return "an empty segment";
  if (segments.some((s) => s === "." || s === "..")) return 'a "." or ".." segment';
  const name = segments[segments.length - 1]!;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (!allowed.has(ext)) return ext ? `extension .${ext} is not served` : "no extension, so it is not served";
  return undefined;
}

export function mb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB` : `${Math.ceil(bytes / 1024)} KB`;
}
