// 元のファイルの方が新しければ、組み立て直す（git から持ってきて使う時のため。配布した物では何もしない）
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const newest = path => (!existsSync(path) ? 0 : statSync(path).isFile() ? statSync(path).mtimeMs
	: Math.max(0, ...readdirSync(path, { withFileTypes: true, recursive: true }).filter(f => f.isFile()).map(f => statSync(join(f.parentPath, f.name)).mtimeMs)));

/** out（組み立てた物）を from（元のファイルやフォルダ）より新しくする。できなければ false */
export function fresh(root, out, from, what, args = []) {
	const vite = join(root, "node_modules/vite/bin/vite.js"), made = join(root, out);
	if (existsSync(vite) && existsSync(join(root, "cli")) && from.some(f => newest(join(root, f)) > newest(made))) {
		process.stderr.write(`${what}を組み立てている…\n`);
		try { execFileSync(process.execPath, [vite, "build", ...args, "--logLevel", "error"], { cwd: root, stdio: ["ignore", 2, 2] }); }
		catch { process.stderr.write("組み立てに失敗した\n"); return false; }
	}
	return existsSync(made);
}
