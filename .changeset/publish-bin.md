---
"@commercus/storefront": minor
---

New: the `commercus-storefront` bin publishes a built site to Commercus from GitHub Actions
(`publish <dir> [--dry-run]`, `report-failure`), with the job's OIDC token and no secrets: it sends
the manifest, uploads only the files Commercus lacks to presigned URLs, finalizes and waits until
the release is live, and writes the job summary.
