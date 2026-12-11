// Fetches Commercus' OpenAPI specs of the storefront and publish APIs into api/storefront.yaml and
// api/publish.yaml; `npm run sync-api` then regenerates src/generated/ from them. Commit them all.
// The default source is staging, which runs the Commercus repository's main branch;
// COMMERCUS_SPEC_URL names another: a base URL (the spec of group <name> is <base>/<name>), or a
// directory (the backend's api/ in a checkout of a branch that is not on staging yet: <dir>/<name>.yaml).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const SPECS = ["storefront", "publish"];
const base = process.env.COMMERCUS_SPEC_URL ?? "https://api.commercus.ruddur.cloud/docs.yaml";

for (const name of SPECS) {
  let source;
  let spec;
  if (/^https?:/.test(base)) {
    source = `${base.replace(/\/$/, "")}/${name}`;
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Could not fetch ${source}: ${response.status}`);
    spec = await response.text();
  } else {
    source = join(base, `${name}.yaml`);
    spec = await readFile(source, "utf8");
  }
  await writeFile(new URL(`../api/${name}.yaml`, import.meta.url), spec);
  console.log(`api/${name}.yaml updated from ${source}`);
}
