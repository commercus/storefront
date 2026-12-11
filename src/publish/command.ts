import { appendFileSync, readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type {
  BeginSiteReleaseRequest,
  BeginSiteReleaseResponse,
  ReportFailedBuildRequest,
  Problem,
  PublishedReleaseResponse,
  CreateSiteReleaseUploadsRequest,
  SiteReleaseUploadsResponse,
} from "./api.js";
import { type BuildFile, check, mb, scan } from "./manifest.js";
import { hasOidc, oidcToken } from "./oidc.js";

export const DEFAULT_PUBLISH_URL = "https://api.commercus.nl/api/v1/publish";

type Env = Record<string, string | undefined>;

export interface Timing {
  /** Between two looks at a release being finalized. */
  pollInterval: number;
  /** How long to wait for a release to go live, after finalize. */
  pollTimeout: number;
  /** The first wait before a retry; doubles with every attempt. */
  retryDelay: number;
  /** Uploads at the same time. */
  parallel: number;
}

const TIMING: Timing = { pollInterval: 3000, pollTimeout: 15 * 60_000, retryDelay: 1000, parallel: 6 };

export interface Io {
  env: Env;
  out(line: string): void;
  err(line: string): void;
  version: string;
  fetch?: typeof fetch;
  timing?: Partial<Timing>;
}

const USAGE = `Usage:
  commercus-storefront publish <dir> [--dry-run]   publish a built site to Commercus
  commercus-storefront report-failure              tell Commercus this build failed

publish runs in a GitHub Actions job with "permissions: id-token: write". Without that, only
--dry-run works: it checks the build against Commercus' rules and publishes nothing.

Environment: SITE_URL (the shop's address), COMMERCUS_PUBLISH_URL (default
${DEFAULT_PUBLISH_URL}), COMMERCUS_PUBLISH_AUDIENCE (default: that URL's origin).`;

/** A refusal or failure, said in one line that is safe to log (no tokens, no presigned URLs). */
export class PublishError extends Error {
  constructor(
    message: string,
    readonly problem?: Problem,
  ) {
    super(message);
    this.name = "PublishError";
  }
}

/** Runs the command line `argv` (without node and the script); resolves to the exit code. */
export async function run(argv: string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  const flags = rest.filter((a) => a.startsWith("-"));
  const args = rest.filter((a) => !a.startsWith("-"));
  if (command === "--version" || command === "-v") {
    io.out(io.version);
    return 0;
  }
  if (command === "--help" || command === "-h" || command === "help") {
    io.out(USAGE);
    return 0;
  }
  if (!command) {
    io.err(USAGE);
    return 2;
  }

  const unknown = flags.filter((f) => !(command === "publish" && f === "--dry-run"));
  if (unknown.length || (command === "publish" && args.length !== 1) || (command === "report-failure" && args.length)) {
    io.err(USAGE);
    return 2;
  }
  try {
    if (command === "publish") return await publish(args[0]!, flags.includes("--dry-run"), io);
    if (command === "report-failure") return await reportFailure(io);
    io.err(`Unknown command "${command}".\n\n${USAGE}`);
    return 2;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    error(io, message);
    for (const v of (e instanceof PublishError && e.problem?.violations) || []) io.err(`  ${v.path ?? "(manifest)"}: ${v.problem}`);
    summary(io.env, `### Publishing failed\n\n${message}\n`);
    return 1;
  }
}

async function publish(dir: string, dryRun: boolean, io: Io): Promise<number> {
  const { env } = io;
  const root = resolve(dir);
  if (!(await stat(root).catch(() => null))?.isDirectory()) throw new PublishError(`${dir} is not a directory: build the site first`);

  const files = await scan(root);
  const manifest = files.map(({ path, sha256, size }) => ({ path, sha256, size }));
  const total = manifest.reduce((s, e) => s + e.size, 0);
  const blobs = new Map<string, BuildFile>();
  for (const f of files) if (!blobs.has(f.sha256)) blobs.set(f.sha256, f);
  const siteUrl = origin(env.SITE_URL);
  io.out(`${dir}: ${files.length} files, ${mb(total)}, ${blobs.size} distinct${siteUrl ? `, for ${siteUrl}` : ""}`);

  const violations = check(manifest);
  if (violations.length) {
    for (const v of violations) io.err(`  ${v.path ?? "(build)"}: ${v.problem}`);
    throw new PublishError(`the build breaks ${violations.length} of Commercus' rules for a site`);
  }
  if (!siteUrl) {
    if (!dryRun) throw new PublishError("SITE_URL is not set: the shop's address (https:// and its domain)");
    io.out("SITE_URL is not set: a publish needs it.");
  }

  if (dryRun) {
    io.out("Dry run: the build meets the rules; nothing was published.");
    summary(env, `### Dry run\n\n${files.length} files, ${mb(total)}: the build meets Commercus' rules. Nothing was published.\n`);
    return 0;
  }
  if (!hasOidc(env)) {
    throw new PublishError(
      "no GitHub Actions OIDC token: publishing works only in a GitHub Actions job with " +
        '"permissions: id-token: write". Locally, --dry-run checks the build without publishing.',
    );
  }

  const api = client(io);
  const begin: BeginSiteReleaseRequest = { manifest, siteUrl: siteUrl!, client: `@commercus/storefront@${io.version}` };
  const buildId = buildIdOf(env);
  if (buildId) begin.buildId = buildId;

  const started = await api.call<BeginSiteReleaseResponse>("POST", "/releases", begin);
  if (started.unchanged) {
    const which = started.number ? `release #${started.number}` : "the live release";
    io.out(`Nothing changed: ${which} is this very build.`);
    summary(env, `### Nothing changed\n\n${siteUrl} already serves this build (${which}).\n`);
    return 0;
  }

  const { releaseId, number } = started;
  const newBytes = started.uploads.reduce((s, u) => s + (blobs.get(u.sha256)?.size ?? 0), 0);
  io.out(`Release #${number}: uploading ${started.uploads.length} of ${blobs.size} blobs (${mb(newBytes)}).`);
  const reissued = await upload(api, io, releaseId, started, blobs);
  if (started.uploads.length) io.out(`Uploaded ${started.uploads.length} blobs${reissued ? `, with ${reissued} fresh set(s) of URLs` : ""}.`);

  let release = await api.call<PublishedReleaseResponse>("POST", `/releases/${encodeURIComponent(releaseId)}/finalize`);
  io.out(`Release #${number}: finalizing.`);
  const timing = { ...TIMING, ...io.timing };
  const deadline = Date.now() + timing.pollTimeout;
  let seen = release.status;
  while (!done(release)) {
    if (Date.now() > deadline) throw new PublishError(`release #${number} is still ${release.status} after ${timing.pollTimeout / 60_000} minutes`);
    await sleep(timing.pollInterval);
    release = await api.call<PublishedReleaseResponse>("GET", `/releases/${encodeURIComponent(releaseId)}`);
    if (release.status !== seen) io.out(`Release #${number}: ${(seen = release.status)}.`);
  }

  const facts = `${files.length} files, ${mb(total)}, ${mb(release.newBytes ?? newBytes)} new`;
  if (release.live) {
    io.out(`Release #${number} is live on ${release.siteUrl}.`);
    summary(env, `### Release #${number} is live\n\n${release.siteUrl}: ${facts}.\n`);
    return 0;
  }
  if (release.status === "READY") {
    io.out(`Release #${number} is ready, but not live: the shop is pinned to another release. Activate it in the Commercus admin.`);
    summary(env, `### Release #${number} is ready, not live\n\nThe shop is pinned to another release; activate this one under Website in the Commercus admin. ${facts}.\n`);
    return 0;
  }
  throw new PublishError(`release #${number} ${release.status}${release.failure ? `: ${release.failure}` : ""}`);
}

const done = (r: PublishedReleaseResponse) => r.live || r.status === "FAILED" || r.status === "EXPIRED" || r.status === "PRUNED" || (r.status === "READY" && r.pinned);

/** PUTs the new blobs, `parallel` at a time, with retries; re-issues the URLs when they expired. */
async function upload(api: Api, io: Io, releaseId: string, started: { uploads: { sha256: string; url: string }[]; expiresAt: string }, blobs: Map<string, BuildFile>) {
  const timing = { ...TIMING, ...io.timing };
  const fetchFn = io.fetch ?? fetch;
  const urls = new Map(started.uploads.map((u) => [u.sha256, u.url]));
  const pending = new Set(urls.keys());
  let expires = Date.parse(started.expiresAt);
  let refreshing: Promise<void> | undefined;
  let reissued = 0;

  const refresh = () =>
    (refreshing ??= (async () => {
      const body: CreateSiteReleaseUploadsRequest = { sha256: [...pending] };
      const fresh = await api.call<SiteReleaseUploadsResponse>("POST", `/releases/${encodeURIComponent(releaseId)}/uploads`, body);
      for (const u of fresh.uploads) urls.set(u.sha256, u.url);
      expires = Date.parse(fresh.expiresAt);
      reissued++;
    })().finally(() => (refreshing = undefined)));

  const put = async (sha: string) => {
    const blob = blobs.get(sha);
    if (!blob) throw new PublishError(`Commercus asked for a blob that is not in the build (${sha.slice(0, 12)}…)`);
    let failures = 0;
    let reissues = 0;
    for (;;) {
      if (refreshing) await refreshing;
      if (Date.now() >= expires - 30_000) await refresh();
      const url = urls.get(sha);
      if (!url) throw new PublishError(`Commercus gave no upload URL for ${blob.path}`);
      let status = 0;
      let reason = "network error";
      try {
        const res = await fetchFn(url, {
          method: "PUT",
          body: await readFile(blob.file),
          headers: { "Content-Type": "application/octet-stream" },
          signal: AbortSignal.timeout(5 * 60_000),
        });
        status = res.status;
        reason = `${res.status}${s3Code(await res.text().catch(() => ""))}`;
        if (res.ok) {
          pending.delete(sha);
          return;
        }
      } catch {
        // A network error: retried below. Its message may hold the URL, so it is not shown.
      }
      // 403: the URL expired (or the clock disagrees): fresh URLs, unless another upload got them already.
      if (status === 403 && reissues < 2) {
        reissues++;
        if (urls.get(sha) === url) await refresh();
        continue;
      }
      if ((status === 0 || status === 408 || status === 429 || status >= 500) && ++failures < 4) {
        await sleep(timing.retryDelay * 2 ** (failures - 1));
        continue;
      }
      throw new PublishError(`uploading ${blob.path} failed: ${reason}`);
    }
  };

  const queue = [...urls.keys()];
  const worker = async () => {
    for (let sha = queue.shift(); sha !== undefined; sha = queue.shift()) await put(sha);
  };
  await Promise.all(Array.from({ length: Math.min(timing.parallel, queue.length) }, worker));
  return reissued;
}

/** The S3 error code in an error body, e.g. ` AccessDenied`; never the rest, which may echo the request. */
function s3Code(body: string): string {
  const code = /<Code>([A-Za-z]+)<\/Code>/.exec(body)?.[1];
  return code ? ` ${code}` : "";
}

async function reportFailure(io: Io): Promise<number> {
  const { env } = io;
  if (!hasOidc(env)) {
    throw new PublishError('no GitHub Actions OIDC token: report-failure works only in a GitHub Actions job with "permissions: id-token: write"');
  }
  const body: ReportFailedBuildRequest = { client: `@commercus/storefront@${io.version}` };
  const buildId = buildIdOf(env);
  if (buildId) body.buildId = buildId;
  if (env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID) {
    body.runUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}${env.GITHUB_RUN_ATTEMPT ? `/attempts/${env.GITHUB_RUN_ATTEMPT}` : ""}`;
  }
  await client(io).call("POST", "/builds/failed", body);
  io.out("Commercus knows this build failed.");
  return 0;
}

interface Api {
  call<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
}

/** The publish API, a fresh OIDC token on every call; retries what was certainly not done. */
function client(io: Io): Api {
  const { env } = io;
  const fetchFn = io.fetch ?? fetch;
  const timing = { ...TIMING, ...io.timing };
  const base = (env.COMMERCUS_PUBLISH_URL || DEFAULT_PUBLISH_URL).replace(/\/+$/, "");
  const audience = env.COMMERCUS_PUBLISH_AUDIENCE || new URL(base).origin;
  return {
    async call<T>(method: string, path: string, body?: unknown): Promise<T> {
      for (let attempt = 1; ; attempt++) {
        const token = await oidcToken(env, audience, fetchFn, timing.retryDelay);
        let res: Response;
        try {
          res = await fetchFn(base + path, {
            method,
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "application/json",
              "User-Agent": `commercus-storefront/${io.version}`,
              ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(60_000),
          });
        } catch {
          if (attempt < 3) {
            await sleep(timing.retryDelay * attempt);
            continue;
          }
          throw new PublishError(`${method} ${path}: no answer from Commercus at ${new URL(base).host}`);
        }
        const text = await res.text();
        if (res.ok) return (text ? JSON.parse(text) : {}) as T;
        if ([429, 502, 503, 504].includes(res.status) && attempt < 3) {
          const after = Number(res.headers.get("Retry-After"));
          await sleep(Math.min(after > 0 ? after * 1000 : timing.retryDelay * attempt, 30_000));
          continue;
        }
        let problem: Problem | undefined;
        try {
          problem = JSON.parse(text) as Problem;
        } catch {
          problem = undefined;
        }
        const what = problem?.code ? ` ${problem.code}` : "";
        throw new PublishError(`${method} ${path}: Commercus answered ${res.status}${what}${problem?.detail ? `: ${problem.detail}` : ""}`, problem);
      }
    },
  };
}

/** The `build_id` input Commercus dispatched this run with, from the event payload. */
function buildIdOf(env: Env): string | undefined {
  if (!env.GITHUB_EVENT_PATH) return undefined;
  try {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) as { inputs?: { build_id?: unknown } };
    const id = event.inputs?.build_id;
    return typeof id === "string" && id.trim() ? id.trim() : undefined;
  } catch {
    return undefined;
  }
}

function origin(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    throw new PublishError(`SITE_URL is not a URL: ${url}`);
  }
}

function summary(env: Env, markdown: string) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(env.GITHUB_STEP_SUMMARY, markdown + "\n");
  } catch {
    // A summary is a courtesy; the log says the same.
  }
}

function error(io: Io, message: string) {
  io.err(io.env.GITHUB_ACTIONS === "true" ? `::error::${message}` : `Error: ${message}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
