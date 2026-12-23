// 配布物の試験: 組み立てたアプリ（dist/release/*-unpacked）を、入れた人と同じ呼び方でコマンドとして使う
// 使い方: node tools/package-test.mjs   （先に npm run dist:linux か dist:win）
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "../.."), win = process.platform === "win32";
const jsim = join(root, "dist/release", win ? "win-unpacked/bin/jsim.cmd" : "linux-unpacked/jsim");
const dir = mkdtempSync(join(tmpdir(), "jsim 試験 "));   // 空白と日本語の入った場所で
let bad = 0;

function run(args, { code = 0, has = "", env = {} } = {}) {
	const { DISPLAY: _d, WAYLAND_DISPLAY: _w, ...bare } = process.env;   // 画面の無いサーバーのつもりで
	const t = Date.now();
	const r = win ? spawnSync(`"${jsim}" ${args.map(a => `"${a}"`).join(" ")}`, { cwd: dir, shell: true, encoding: "utf8", timeout: 180000, env: { ...process.env, ...env } })
		: spawnSync(jsim, args, { cwd: dir, encoding: "utf8", timeout: 180000, env: { ...bare, ...env } });
	const out = (r.stdout ?? "") + (r.stderr ?? ""), ok = r.status === code && out.includes(has);
	report(ok, `jsim ${args.join(" ")}${Object.keys(env).length > 0 ? `（${Object.entries(env).map(e => e.join("=")).join(" ")}）` : ""}`, `${Date.now() - t} ms`, ok ? "" : `終了コード ${r.status}（${code} のはず）\n${out}${r.error ?? ""}`);
}
function report(ok, what, note, why) {
	console.log(`${ok ? "OK" : "NG"}  ${what}  ${note}${why ? `\n    ${why.trim().replace(/\n/g, "\n    ")}` : ""}`);
	if (!ok) bad++;
}
/** 絵が、組み立てた画面の途中や白紙でないか。床の模様まで描けた絵は、細かいので大きくなる */
function drawn(name) {
	const p = join(dir, name), size = existsSync(p) ? statSync(p).size : 0;
	report(size > 300000, `${name} に 3D が写っている`, `${Math.round(size / 1024)} KB`, "");
}

try {
	run(["--version"], { has: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version });
	run(["--help"], { has: "よく使う" });
	run(["new", "行.cfg", "--sample", "basic"]);
	run(["check", "行.cfg"]);
	run(["run", "行.cfg", "--hours", "1"], { has: "シンク1" });
	run(["exp", "行.cfg", "--reps", "2"], { has: "95%" });
	run(["render", "行.cfg", "iso", "-o", "絵.png"]);
	drawn("絵.png");
	run(["render", "行.cfg", "top", "-o", "軟.png"], { env: { JSIM_SOFT_GL: "1" } });
	drawn("軟.png");
	run(["report", "行.cfg", "-o", "報告.html"]);
	drawn("報告.html");
	run(["render", "行.cfg", "iso", "-o", join("無い所", "絵.png")], { code: 4 });
	run(["rnu", "行.cfg"], { code: 2, has: "知らない命令" });
	run(["run", "無い.cfg"], { code: 4 });
}
finally { rmSync(dir, { recursive: true, force: true }); }
console.log(bad === 0 ? "すべて OK" : `NG ${bad} 件`);
process.exitCode = bad === 0 ? 0 : 1;
