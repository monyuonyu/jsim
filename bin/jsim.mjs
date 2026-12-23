#!/usr/bin/env node
// jsim のコマンドの入口。まとめたファイル（dist/cli/jsim.mjs）を動かす
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fresh } from "./fresh.mjs";

const root = join(dirname(realpathSync(fileURLToPath(import.meta.url))), ".."), out = "dist/cli/jsim.mjs";
if (!fresh(root, out, ["cli", "app/src", "src", "bin", "resources/inputs", "vite.cli.config.ts"], "jsim ", ["-c", "vite.cli.config.ts"])) {
	process.stderr.write("組み立てた物が無い。npm install をしてから使う\n");
	process.exit(4);
}
await import(pathToFileURL(join(root, out)).href);
