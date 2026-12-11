/**
 * Commercus' publish API, GitHub's OIDC token endpoint and the S3 bucket, as one HTTP server on
 * localhost, enough for the bin's tests. Like the real ones, a token is good for one call, and a
 * presigned URL stops working once it expired (here: once newer URLs were issued, when asked to).
 */
import { createHash } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { BeginSiteReleaseRequest, ManifestEntry, PublishedReleaseResponse } from "../src/publish/api.js";

export interface Call {
  method: string;
  path: string;
  auth: string | undefined;
  body: unknown;
}

export interface Scenario {
  /** Blobs Commercus already has: no upload URL for them. */
  have?: string[];
  /** The live release is this build. */
  unchanged?: boolean;
  /** The first URLs issued answer 403 (expired), until new ones are issued. */
  expireFirst?: boolean;
  /** The first PUT of every blob fails with a 500. */
  flakyPuts?: boolean;
  /** What `POST /releases` answers instead, e.g. a 422 problem. */
  beginProblem?: { status: number; body: unknown };
  /** The statuses `GET /releases/{id}` answers with, in turn; the last one repeats. */
  polls?: Partial<PublishedReleaseResponse>[];
}

export async function fakePublish(scenario: Scenario = {}) {
  const calls: Call[] = [];
  const issued: string[] = [];
  const audiences: string[] = [];
  const used = new Set<string>();
  const stored = new Map<string, Buffer>();
  const puts: string[] = [];
  let generation = 1;
  let validFrom = scenario.expireFirst ? 2 : 1;
  let inflight = 0;
  let maxInflight = 0;
  const flaked = new Set<string>();
  let manifest: ManifestEntry[] = [];
  let polls = 0;
  let base = "";

  const release = (over: Partial<PublishedReleaseResponse> = {}): PublishedReleaseResponse => ({
    releaseId: "r-1",
    number: 7,
    status: "PROCESSING",
    live: false,
    pinned: false,
    siteUrl: "https://jouwwinkel.nl",
    fileCount: 3,
    totalBytes: 3_000,
    newBytes: 1_000,
    ...over,
  });
  const urlFor = (sha: string) => `${base}/s3/commercus-shop-site/blobs/sha256/${sha}?X-Amz-Expires=3600&X-Amz-Signature=sig${generation}`;
  const missing = () => [...new Set(manifest.map((e) => e.sha256))].filter((s) => !(scenario.have ?? []).includes(s));

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url!, base);
    const send = (status: number, body?: unknown, type = "application/json") => {
      res.writeHead(status, body === undefined ? {} : { "Content-Type": type });
      res.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
    };

    if (url.pathname === "/oidc") {
      if (req.headers.authorization !== "Bearer request-token") return send(401, { message: "Bad credentials" });
      audiences.push(url.searchParams.get("audience") ?? "");
      const token = `oidc-token-${issued.length + 1}`;
      issued.push(token);
      return send(200, { count: 1, value: token });
    }

    if (url.pathname.startsWith("/s3/")) {
      const sha = url.pathname.split("/").pop()!;
      puts.push(sha);
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      await new Promise((r) => setTimeout(r, 10));
      inflight--;
      const signedIn = Number(url.searchParams.get("X-Amz-Signature")!.slice(3));
      if (signedIn < validFrom) return send(403, "<Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>", "application/xml");
      if (scenario.flakyPuts && !flaked.has(sha)) {
        flaked.add(sha);
        return send(500, "<Error><Code>InternalError</Code></Error>", "application/xml");
      }
      if (createHash("sha256").update(raw).digest("hex") !== sha) return send(400, "<Error><Code>BadDigest</Code></Error>", "application/xml");
      stored.set(sha, raw);
      return send(200);
    }

    const body = raw.length ? JSON.parse(raw.toString()) : undefined;
    const auth = req.headers.authorization;
    calls.push({ method: req.method!, path: url.pathname, auth, body });
    const token = auth?.replace(/^Bearer /, "");
    if (!token || !issued.includes(token) || used.has(token)) return send(401, { status: 401, code: "PUBLISH_TOKEN_INVALID" });
    used.add(token);

    const path = url.pathname.replace(/^\/api\/v1\/publish/, "");
    if (req.method === "POST" && path === "/releases") {
      if (scenario.beginProblem) return send(scenario.beginProblem.status, scenario.beginProblem.body, "application/problem+json");
      manifest = (body as BeginSiteReleaseRequest).manifest;
      if (scenario.unchanged) return send(200, { unchanged: true, releaseId: "r-0", number: 6 });
      return send(201, { unchanged: false, releaseId: "r-1", number: 7, uploads: missing().map((sha256) => ({ sha256, url: urlFor(sha256) })), expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    }
    if (req.method === "POST" && path === "/releases/r-1/uploads") {
      validFrom = ++generation;
      const wanted = (body as { sha256: string[] }).sha256;
      return send(200, { uploads: wanted.map((sha256) => ({ sha256, url: urlFor(sha256) })), expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    }
    if (req.method === "POST" && path === "/releases/r-1/finalize") {
      const absent = missing().filter((s) => !stored.has(s));
      if (absent.length) return send(409, { status: 409, code: "BLOBS_MISSING", detail: `${absent.length} blobs missing` });
      return send(202, release());
    }
    if (req.method === "GET" && path === "/releases/r-1") {
      const list = scenario.polls ?? [{ status: "READY", live: true }];
      return send(200, release(list[Math.min(polls++, list.length - 1)]));
    }
    if (req.method === "POST" && path === "/builds/failed") return send(204);
    return send(404, { status: 404, code: "NOT_FOUND" });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    base,
    calls,
    issued,
    used,
    audiences,
    stored,
    puts,
    get maxInflight() {
      return maxInflight;
    },
    /** The calls to the publish API, as `METHOD /path`. */
    route: () => calls.map((c) => `${c.method} ${c.path.replace(/^\/api\/v1\/publish/, "")}`),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
