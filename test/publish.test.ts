import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run, type Timing } from "../src/publish/command.js";
import { check, LIMITS, scan } from "../src/publish/manifest.js";
import { fakePublish, type Scenario } from "./fake-publish.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** A built site in a fresh directory: `files` maps paths to contents. */
function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "commercus-dist-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const SITE = {
  "index.html": "<h1>Home</h1>",
  "404.html": "<h1>Niet gevonden</h1>",
  "producten/draak/index.html": "<h1>Draak</h1>",
  "over-ons/index.html": "<h1>Home</h1>", // the same bytes as index.html: one blob
  "_astro/app.Bx1.js": "console.log(1)",
  "favicon.svg": "<svg/>",
};

let servers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
});

async function setup(scenario?: Scenario, files: Record<string, string> = SITE, env: Record<string, string> = {}) {
  const fake = await fakePublish(scenario);
  servers.push(fake);
  const dir = build(files);
  const work = mkdtempSync(join(tmpdir(), "commercus-gh-"));
  const summaryFile = join(work, "summary.md");
  writeFileSync(join(work, "event.json"), JSON.stringify({ inputs: { build_id: "b-42" } }));
  const out: string[] = [];
  const err: string[] = [];
  const io = {
    env: {
      SITE_URL: "https://jouwwinkel.nl/",
      ACTIONS_ID_TOKEN_REQUEST_URL: `${fake.base}/oidc?api-version=2.0`,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request-token",
      COMMERCUS_PUBLISH_URL: `${fake.base}/api/v1/publish`,
      GITHUB_STEP_SUMMARY: summaryFile,
      GITHUB_EVENT_PATH: join(work, "event.json"),
      ...env,
    } as Record<string, string | undefined>,
    out: (l: string) => out.push(l),
    err: (l: string) => err.push(l),
    version: "0.3.0",
    timing: { pollInterval: 5, retryDelay: 1 } as Partial<Timing>,
  };
  const summary = () => {
    try {
      return readFileSync(summaryFile, "utf8");
    } catch {
      return "";
    }
  };
  /** Everything the bin printed or wrote, to check that no secret is in it. */
  const printed = () => [...out, ...err, summary()].join("\n");
  return { fake, dir, io, out, err, summary, printed };
}

describe("publish", () => {
  it("begins, uploads what Commercus lacks, finalizes and waits until the release is live", async () => {
    const { fake, dir, io, out, summary, printed } = await setup({
      have: [sha("<svg/>")],
      polls: [{ status: "PROCESSING" }, { status: "READY" }, { status: "READY", live: true }],
    });
    expect(await run(["publish", dir], io)).toBe(0);

    expect(fake.route()).toEqual([
      "POST /releases",
      "POST /releases/r-1/finalize",
      "GET /releases/r-1",
      "GET /releases/r-1",
      "GET /releases/r-1",
    ]);
    const begin = fake.calls[0]!.body as { manifest: { path: string }[]; siteUrl: string; buildId: string; client: string };
    expect(begin.manifest.map((e) => e.path)).toEqual([
      "404.html", "_astro/app.Bx1.js", "favicon.svg", "index.html", "over-ons/index.html", "producten/draak/index.html",
    ]);
    expect(begin.manifest[3]).toEqual({ path: "index.html", sha256: sha("<h1>Home</h1>"), size: 13 });
    expect(begin).toMatchObject({ siteUrl: "https://jouwwinkel.nl", buildId: "b-42", client: "@commercus/storefront@0.3.0" });

    // Five files have distinct content; Commercus has the favicon already.
    expect([...fake.stored.keys()].sort()).toEqual(
      [sha("<h1>Home</h1>"), sha("<h1>Niet gevonden</h1>"), sha("<h1>Draak</h1>"), sha("console.log(1)")].sort(),
    );
    expect(out.join("\n")).toContain("Release #7 is live on https://jouwwinkel.nl");
    expect(summary()).toContain("### Release #7 is live");
    expect(printed()).not.toMatch(/oidc-token|request-token|X-Amz-Signature|sig\d/);
  });

  it("asks for a fresh OIDC token, for the publish URL's origin, on every call", async () => {
    const { fake, dir, io } = await setup();
    expect(await run(["publish", dir], io)).toBe(0);
    expect(fake.calls.map((c) => c.auth)).toEqual(fake.issued.map((t) => `Bearer ${t}`));
    expect(new Set(fake.calls.map((c) => c.auth)).size).toBe(fake.calls.length);
    expect(new Set(fake.audiences)).toEqual(new Set([fake.base]));
  });

  it("uses COMMERCUS_PUBLISH_AUDIENCE when it is set", async () => {
    const { fake, dir, io } = await setup({}, SITE, { COMMERCUS_PUBLISH_AUDIENCE: "https://commercus.example" });
    expect(await run(["publish", dir], io)).toBe(0);
    expect(new Set(fake.audiences)).toEqual(new Set(["https://commercus.example"]));
  });

  it("fails clearly when GitHub refuses the OIDC token", async () => {
    const { fake, dir, io, err } = await setup({}, SITE, { ACTIONS_ID_TOKEN_REQUEST_TOKEN: "wrong" });
    expect(await run(["publish", dir], io)).toBe(1);
    expect(err.join("\n")).toContain("could not get an OIDC token from GitHub (GitHub answered 401)");
    expect(fake.calls).toEqual([]);
  });

  it("stops when the live release is this very build", async () => {
    const { fake, dir, io, out, summary } = await setup({ unchanged: true });
    expect(await run(["publish", dir], io)).toBe(0);
    expect(fake.route()).toEqual(["POST /releases"]);
    expect(fake.puts).toEqual([]);
    expect(out.join("\n")).toContain("Nothing changed: release #6 is this very build.");
    expect(summary()).toContain("### Nothing changed");
  });

  it("uploads six at a time", async () => {
    const files: Record<string, string> = { "index.html": "home" };
    for (let i = 0; i < 30; i++) files[`p/${i}/index.html`] = `page ${i}`;
    const { fake, dir, io } = await setup({}, files);
    expect(await run(["publish", dir], io)).toBe(0);
    expect(fake.stored.size).toBe(31);
    expect(fake.maxInflight).toBe(6);
  });

  it("retries an upload that failed", async () => {
    const { fake, dir, io } = await setup({ flakyPuts: true });
    expect(await run(["publish", dir], io)).toBe(0);
    expect(fake.stored.size).toBe(5);
    expect(fake.puts).toHaveLength(10);
  });

  it("asks for fresh upload URLs, once, when they expired", async () => {
    const { fake, dir, io, printed } = await setup({ expireFirst: true });
    expect(await run(["publish", dir], io)).toBe(0);
    expect(fake.route()).toEqual(["POST /releases", "POST /releases/r-1/uploads", "POST /releases/r-1/finalize", "GET /releases/r-1"]);
    expect((fake.calls[1]!.body as { sha256: string[] }).sha256).toHaveLength(5);
    expect(fake.stored.size).toBe(5);
    expect(printed()).not.toMatch(/X-Amz-Signature|sig\d/);
  });

  it("says why a release FAILED, and fails", async () => {
    const { dir, io, err, summary } = await setup({ polls: [{ status: "FAILED", failure: "blob abc… is not what the manifest says" }] });
    expect(await run(["publish", dir], io)).toBe(1);
    expect(err.join("\n")).toContain("release #7 FAILED: blob abc… is not what the manifest says");
    expect(summary()).toContain("### Publishing failed");
  });

  it("annotates the failure in GitHub Actions", async () => {
    const { dir, io, err } = await setup({ polls: [{ status: "FAILED" }] }, SITE, { GITHUB_ACTIONS: "true" });
    expect(await run(["publish", dir], io)).toBe(1);
    expect(err).toContain("::error::release #7 FAILED");
  });

  it("is done when the release is READY but the shop is pinned to another", async () => {
    const { dir, io, out } = await setup({ polls: [{ status: "READY", pinned: true }] });
    expect(await run(["publish", dir], io)).toBe(0);
    expect(out.join("\n")).toContain("Release #7 is ready, but not live");
  });

  it("gives up when the release does not go live in time", async () => {
    const { dir, io, err } = await setup({ polls: [{ status: "PROCESSING" }] });
    io.timing = { ...io.timing, pollTimeout: 50 };
    expect(await run(["publish", dir], io)).toBe(1);
    expect(err.join("\n")).toContain("release #7 is still PROCESSING");
  });

  it("lists the violations Commercus found", async () => {
    const problem = {
      status: 422,
      code: "MANIFEST_INVALID",
      detail: "The manifest breaks 1 rule",
      violations: [{ path: "favicon.svg", problem: "too big" }],
    };
    const { dir, io, err } = await setup({ beginProblem: { status: 422, body: problem } });
    expect(await run(["publish", dir], io)).toBe(1);
    expect(err.join("\n")).toContain("POST /releases: Commercus answered 422 MANIFEST_INVALID: The manifest breaks 1 rule");
    expect(err).toContain("  favicon.svg: too big");
  });

  it("checks the manifest before it asks Commercus anything", async () => {
    const { fake, dir, io, err } = await setup({}, { "home.html": "x", ".DS_Store": "x", "a%20b.html": "x", "_headers": "x" });
    expect(await run(["publish", dir], io)).toBe(1);
    const said = err.join("\n");
    expect(said).toContain("(build): no index.html at the root");
    expect(said).toContain(".DS_Store: no extension, so it is not served");
    expect(said).toContain('a%20b.html: a "%"');
    expect(said).toContain("_headers: no extension");
    expect(said).toContain("the build breaks 4 of Commercus' rules");
    expect(fake.calls).toEqual([]);
    expect(fake.issued).toEqual([]);
  });

  it("without OIDC, refuses to publish but does a dry run", async () => {
    const { fake, dir, io, out, err } = await setup({}, SITE, { ACTIONS_ID_TOKEN_REQUEST_URL: "", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "" });
    expect(await run(["publish", dir], io)).toBe(1);
    expect(err.join("\n")).toContain('only in a GitHub Actions job with "permissions: id-token: write"');
    expect(await run(["publish", dir, "--dry-run"], io)).toBe(0);
    expect(out.join("\n")).toContain("Dry run: the build meets the rules; nothing was published.");
    expect(fake.calls).toEqual([]);
  });

  it("needs SITE_URL to publish, not for a dry run", async () => {
    const { dir, io, err } = await setup({}, SITE, { SITE_URL: "" });
    expect(await run(["publish", dir, "--dry-run"], io)).toBe(0);
    expect(await run(["publish", dir], io)).toBe(1);
    expect(err.join("\n")).toContain("SITE_URL is not set");
  });

  it("says so when there is no build", async () => {
    const { io, err } = await setup();
    expect(await run(["publish", "/nonexistent/dist", "--dry-run"], io)).toBe(1);
    expect(err.join("\n")).toContain("is not a directory: build the site first");
  });
});

describe("report-failure", () => {
  it("tells Commercus which build failed, and where", async () => {
    const { fake, io } = await setup({}, SITE, {
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "commercus-shops/jouwwinkel",
      GITHUB_RUN_ID: "123",
      GITHUB_RUN_ATTEMPT: "2",
    });
    expect(await run(["report-failure"], io)).toBe(0);
    expect(fake.route()).toEqual(["POST /builds/failed"]);
    expect(fake.calls[0]!.body).toEqual({
      buildId: "b-42",
      runUrl: "https://github.com/commercus-shops/jouwwinkel/actions/runs/123/attempts/2",
      client: "@commercus/storefront@0.3.0",
    });
  });
});

describe("the command line", () => {
  it("rejects what it does not know", async () => {
    const { io } = await setup();
    expect(await run([], io)).toBe(2);
    expect(await run(["deploy"], io)).toBe(2);
    expect(await run(["publish"], io)).toBe(2);
    expect(await run(["publish", "dist", "--force"], io)).toBe(2);
    expect(await run(["--version"], io)).toBe(0);
  });
});

describe("the manifest rules", () => {
  const entry = (path: string, size = 1) => ({ path, sha256: sha(path), size });
  const ok = [entry("index.html")];

  it("accepts a plain site", () => {
    expect(check([...ok, entry("_astro/a.B1.css"), entry("img/Ünïcode.webp"), entry("site.webmanifest")])).toEqual([]);
  });

  it("refuses bad paths", () => {
    const bad = ["/abs.html", "a//b.html", "./a.html", "a/../b.html", "a\\b.html", "a?.html", "a#.html", "a\u0001.html", "é.html", "x.exe"];
    expect(check([...ok, ...bad.map((p) => entry(p))]).map((v) => v.path)).toEqual(bad);
  });

  it("refuses duplicates, deep or long paths, and big files and builds", () => {
    const deep = Array.from({ length: LIMITS.depth }, () => "d").join("/") + "/x.html";
    const long = "a".repeat(LIMITS.pathBytes) + ".html";
    const violations = check([...ok, entry("index.html"), entry(deep), entry(long), entry("big.pdf", LIMITS.fileBytes + 1)]);
    expect(violations.map((v) => v.problem)).toEqual([
      "listed twice",
      "deeper than 16 levels",
      "longer than 512 bytes",
      "26214401 bytes, more than 25 MB",
    ]);
    const many = Array.from({ length: 11 }, (_, i) => entry(`${i}.pdf`, 24 * 1024 * 1024));
    expect(check([...ok, ...many]).map((v) => v.problem)).toEqual(["276824065 bytes in all, more than 250 MB"]);
    expect(check(Array.from({ length: LIMITS.files + 1 }, (_, i) => entry(i ? `${i}.html` : "index.html")))[0]!.problem).toBe(
      "10001 files, more than 10000",
    );
  });

  it("scans a directory into sorted entries with their digests", async () => {
    const dir = build({ "b/index.html": "b", "index.html": "a" });
    expect((await scan(dir)).map(({ path, sha256, size }) => ({ path, sha256, size }))).toEqual([
      { path: "b/index.html", sha256: sha("b"), size: 1 },
      { path: "index.html", sha256: sha("a"), size: 1 },
    ]);
  });
});
