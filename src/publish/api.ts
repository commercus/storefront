/**
 * The publish API of Commercus (`/api/v1/publish`), as the `commercus-storefront` bin uses it.
 *
 * Written by hand from the publishing design, until the backend publishes `api/publish.yaml`
 * (springdoc group `publish`): then these types are generated from it, like `src/generated/`, and
 * this module only names them. Keep every request and response shape here and nowhere else.
 *
 * Every call carries a fresh GitHub Actions OIDC token as `Authorization: Bearer …`; a token is good
 * for one call only. Refusals are RFC 9457 problem documents.
 */

/** One file of the build: its path below the build directory (`/`-separated), its digest and size. */
export interface ManifestEntry {
  path: string;
  /** Lower-case hex. */
  sha256: string;
  size: number;
}

/** `POST /releases`: begins a release of the build in `manifest`. */
export interface BeginRequest {
  manifest: ManifestEntry[];
  /** The origin the site was built for (`SITE_URL`), e.g. `https://jouwwinkel.nl`. */
  siteUrl: string;
  /** The `build_id` input Commercus dispatched the workflow with, if it did. */
  buildId?: string;
  /** The publishing client, e.g. `@commercus/storefront@0.3.0`. */
  client: string;
}

/** Where to PUT one blob: a presigned URL. Never log it. */
export interface Upload {
  sha256: string;
  url: string;
}

/** `200`: the live release is this very build; nothing to upload or finalize. */
export interface BeginUnchanged {
  unchanged: true;
  releaseId?: string;
  number?: number;
}

/** `201`: a release in UPLOADING, with upload URLs for the blobs Commercus does not have yet. */
export interface BeginCreated {
  unchanged?: false;
  releaseId: string;
  number: number;
  uploads: Upload[];
  /** When the upload URLs (and the open release) expire, ISO 8601. */
  expiresAt: string;
}

export type BeginResponse = BeginUnchanged | BeginCreated;

/** `POST /releases/{id}/uploads`: fresh URLs for blobs whose URLs expired. */
export interface UploadsRequest {
  sha256: string[];
}

export interface UploadsResponse {
  uploads: Upload[];
  expiresAt: string;
}

export type ReleaseStatus = "UPLOADING" | "PROCESSING" | "READY" | "FAILED" | "EXPIRED" | "PRUNED";

/**
 * `GET /releases/{id}`, and the `202` of `POST /releases/{id}/finalize`. Done when `live`, when
 * READY and `pinned` (a rollback pinned another release: this one waits to be activated), or when
 * FAILED or EXPIRED.
 */
export interface Release {
  releaseId: string;
  number: number;
  status: ReleaseStatus;
  /** The site serves this release now. */
  live: boolean;
  /** The shop is pinned to another release: a READY release does not go live by itself. */
  pinned: boolean;
  siteUrl: string;
  fileCount?: number;
  totalBytes?: number;
  newBytes?: number;
  /** Why the release FAILED (English, for developers). */
  failure?: string | null;
}

/** `POST /builds/failed`, from an `if: failure()` step: the build did not get as far as a release. */
export interface BuildFailedRequest {
  buildId?: string;
  /** The run's page, `…/actions/runs/<id>/attempts/<attempt>`. */
  runUrl?: string;
  client: string;
}

/** One rule a manifest entry broke; the `violations` of a 422 problem document. */
export interface ManifestViolation {
  /** The entry's path; absent for a rule about the whole manifest. */
  path?: string;
  problem: string;
}

/** An RFC 9457 problem document, as the publish API answers refusals. */
export interface Problem {
  type?: string;
  title?: string;
  status?: number;
  /** Stable code to switch on, e.g. `MANIFEST_INVALID`, `PUBLISH_REPOSITORY_MOVED`. */
  code?: string;
  detail?: string;
  violations?: ManifestViolation[];
}
