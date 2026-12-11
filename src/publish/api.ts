/**
 * The publish API of Commercus (`/api/v1/publish`), as the `commercus-storefront` bin uses it.
 *
 * The shapes are generated from `api/publish.yaml` into `src/generated/publish.ts`
 * (`npm run generate`); this module names them, and every other module takes its shapes from here.
 * Only what the spec does not say is written by hand: the two answers of `beginSiteRelease`, and the
 * problem document of a refusal.
 *
 * Every call carries a fresh GitHub Actions OIDC token as `Authorization: Bearer …`; a token is good
 * for one call only. Refusals are RFC 9457 problem documents.
 */
import type { components } from "../generated/publish.js";

type Schemas = components["schemas"];

/** One file of the build: its path below the build directory (`/`-separated), its digest and size. */
export type ManifestEntry = Schemas["ManifestEntry"];

/** `POST /releases` (`beginSiteRelease`): begins a release of the build in `manifest`. */
export type BeginSiteReleaseRequest = Schemas["BeginSiteReleaseRequest"];

/** Where to PUT one blob: a presigned URL. Never log it. */
export type UploadResponse = Schemas["UploadResponse"];

type BeginAnswer = Schemas["BeginSiteReleaseResponse"];

/** `200`: the live release is this very build; nothing to upload or finalize. */
export type BeginUnchanged = BeginAnswer & { unchanged: true };

/** `201`: a release in UPLOADING, with upload URLs for the blobs Commercus does not have yet. */
export type BeginCreated = BeginAnswer &
  Required<Pick<BeginAnswer, "releaseId" | "number" | "uploads" | "expiresAt">> & { unchanged: false };

/** The answer of `POST /releases`: one schema in the spec, told apart by `unchanged`. */
export type BeginSiteReleaseResponse = BeginUnchanged | BeginCreated;

/** `POST /releases/{id}/uploads` (`createSiteReleaseUploads`): fresh URLs for blobs whose URLs expired. */
export type CreateSiteReleaseUploadsRequest = Schemas["CreateSiteReleaseUploadsRequest"];
export type SiteReleaseUploadsResponse = Schemas["SiteReleaseUploadsResponse"];

/**
 * `GET /releases/{id}` (`getSiteRelease`), and the `202` of `POST /releases/{id}/finalize`. Done
 * when `live`, when READY and `pinned` (a rollback pinned another release: this one waits to be
 * activated), or when FAILED or EXPIRED.
 */
export type PublishedReleaseResponse = Schemas["PublishedReleaseResponse"];
export type ReleaseStatus = PublishedReleaseResponse["status"];

/** `POST /builds/failed` (`reportFailedBuild`), from an `if: failure()` step: the build did not get as far as a release. */
export type ReportFailedBuildRequest = Schemas["ReportFailedBuildRequest"];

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
