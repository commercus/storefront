// Fetches the storefront API's OpenAPI spec into api/storefront.yaml; `npm run sync-api` then
// regenerates src/generated/storefront.ts from it. Commit both. The default source is staging, which
// runs the Commercus repository's main branch; COMMERCUS_SPEC_URL names another, or a file (the
// backend's api/storefront.yaml in a checkout of a branch that is not on staging yet).
import { readFile, writeFile } from "node:fs/promises";

const source = process.env.COMMERCUS_SPEC_URL ?? "https://api.commercus.ruddur.cloud/docs.yaml/storefront";
let spec;
if (/^https?:/.test(source)) {
  const response = await fetch(source);
  if (!response.ok) throw new Error(`Could not fetch ${source}: ${response.status}`);
  spec = await response.text();
} else {
  spec = await readFile(source, "utf8");
}
await writeFile(new URL("../api/storefront.yaml", import.meta.url), spec);
console.log(`api/storefront.yaml updated from ${source}`);
