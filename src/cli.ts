#!/usr/bin/env node
// The `commercus-storefront` bin: publishes a built site to Commercus (see src/publish/).
import { readFileSync } from "node:fs";
import { run } from "./publish/command.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  version,
});
