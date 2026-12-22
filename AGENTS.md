# Notes for AI agents

`@commercus/storefront`: the client of the Commercus storefront API, and the bin that publishes a
shop's built site, published to npm. Shops and agents depend on it, so its behaviour is a contract.

## Layout

- `src/storefront.ts`: the client. The only place that calls `fetch`.
- `src/types.ts`: the public types, named on top of `src/generated/storefront.ts`.
- `src/generated/`: generated from `api/storefront.yaml` and `api/publish.yaml` by
  `npm run generate`. Never edit by hand. `npm run sync-api` fetches the current specs (from
  staging, which runs Commercus' main) first; `COMMERCUS_SPEC_URL` names another base URL, or a
  directory such as `api/` in a Commercus checkout.
- `src/filters.ts`: the filters of a product list and the specifications; pure functions, no DOM.
- `src/hooks/`: `core.ts` holds the hooks once, against `useState` and `useEffect`; `preact.ts` and
  `react.ts` only pass those in.
- `src/elements/`: web components for sites without a framework.
- `src/astro.ts`: the Astro integration (`@commercus/storefront/astro`), the dev server's `/api` proxy.
- `src/cli.ts` and `src/publish/`: the `commercus-storefront` bin, which publishes a built site
  (`publish <dir> [--dry-run]`, `report-failure`). `command.ts` is the flow, `manifest.ts` the scan
  and Commercus' rules for a build, `oidc.ts` the GitHub Actions token.
- `src/publish/api.ts`: names the publish API's requests and responses from
  `src/generated/publish.ts`; only the two answers of `beginSiteRelease` and the problem document
  are written by hand. Every other module takes its shapes from here.
- `test/`: vitest; `fake-api.ts` is the API in memory. `test/ui.test.ts` runs in happy-dom.
  `fake-publish.ts` is the publish API, GitHub's token endpoint and the bucket as one local server.

## Rules

- No runtime dependencies. React and Preact are optional peer dependencies.
- The API is on the shop's own origin, at `/api/v1/storefront`, and knows the shop by its domain:
  no key, no credentials, no cross-origin requests.
- Keep the cart's behaviour: token in storage under `commercus-cart`, a stale cart forgotten, an
  Idempotency-Key on every POST that may be retried, every change through `settle()` so listeners
  hear of it.
- Errors are `StorefrontError` with the API's status, and the `code` and `detail` of its problem
  document; never swallow one silently.
- Every change that users notice gets a changeset (`npm run changeset`): a patch for a fix, a minor
  for a new capability (or a breaking change) while we are at 0.x.
- The bin runs on Node 20 or later, in GitHub Actions only (plus `--dry-run` anywhere). Every call
  to Commercus takes a fresh OIDC token: Commercus accepts each token once. Never print a token or
  a presigned upload URL, not even in an error: S3 error bodies are reduced to their `<Code>`.
- Keep the bin's manifest rules (`src/publish/manifest.ts`) the same as Commercus' own; they only
  exist to fail early, Commercus checks again.
- `npm run typecheck && npm test && npm run build` before a commit.
