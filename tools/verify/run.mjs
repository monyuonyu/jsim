/*
 * 本家（Java 版）と TypeScript 版を、例題ごとに厳しく比べる。
 * - 事象の記録（いつ・どの優先度で・何が起きたか）の CRC が、10000 行ごとに全部同じか
 * - 終わった時の全出力が、行の抜け・余り・順番も含めて同じか
 * - 「誤り」で値の取れなかった出力の数（両方が誤りなら、比べたことにならないので別に数える）
 * --golden ファイル を付けると、Java を使わず、保存しておいた本家の答え（tools/verify/golden.json）と TS 版だけを比べる。
 *   （例題は大きいので同梱していない。JaamSim のソースの src/main/resources/resources/examples を --models で指す）
 * --save-golden ファイル を付けると、本家の答えの要約（事象の CRC と出力の SHA-256）を書き出す。
 *   --collect も付けると、何も走らせず、前に走らせた本家の出力からまとめるだけにする
 * 使い方: node tools/verify/run.mjs [--java クラスの場所] [--jars jar の場所] [--models 例題の場所] [--out 出力先] [--only 名前の一部] [--limit 秒] [--jobs 数]
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, createReadStream, createWriteStream, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (k, v) => { const i = process.argv.indexOf("--" + k); return i < 0 ? v : process.argv[i + 1]; };
if (!arg("models")) { console.error("例題の場所を --models で渡してください（JaamSim のソースの src/main/resources/resources/examples）"); process.exit(2); }
const J = resolve(arg("java", process.env.JAAMSIM_CLASSES ?? "")), jars = resolve(arg("jars", process.env.JAAMSIM_JARS ?? "")), src = resolve(arg("models"));
const out = resolve(arg("out", "/tmp/jsim-verify")), only = arg("only", ""), limit = Number(arg("limit", "600")), jobs = Number(arg("jobs", "2"));
mkdirSync(out, { recursive: true });
if (!existsSync(join(out, "models"))) cpSync(src, join(out, "models"), { recursive: true });
// 今の時刻・字体・ファイルの場所・日付など、シミュレーションの結果でない出力
const IGNORE = /\.(ConfigurationFile|Present(?:Time|Date|Day)\w*|ColladaFile|FontName|ImageFile|SkyboxImage|RealTime\w*|ElapsedRealTime\w*)$/;

const golden = arg("golden") ? JSON.parse(readFileSync(resolve(arg("golden")), "utf8")) : null, save = arg("save-golden"), saved = {};
/** 例題のフォルダの場所は、走らせた場所で変わるので落とす */
const place = l => l.replace(/"[^"]*\/models\//g, '"models/');
/** 比べる中身を短い形にする。荷物が何万個も残る例題では出力が数百 MB になるので、1 行ずつ読む */
async function digest(file) {
	const h = { trace: createHash("sha256"), out: createHash("sha256") }, r = { events: 0, trace: "", outputs: 0, out: "", notes: [] };
	const keep = filter();
	for await (const l of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
		const k = l.split("\t", 1)[0];
		if (l === "" || k === "#seconds") continue;
		if (k.startsWith("#trace")) h.trace.update(l + "\n");
		else if (k === "#events") r.events = Number(l.slice(8));
		else if (k === "入力のエラー" || k === "実行の誤り") r.notes.push(l);
		else if (keep(k)) { r.outputs++; h.out.update(place(l) + "\n"); }
	}
	r.trace = h.trace.digest("hex").slice(0, 24);
	r.out = h.out.digest("hex").slice(0, 24);
	return r;
}
const run = (cmd, args, cwd, file) => new Promise(res => {
	const f = createWriteStream(file), t0 = Date.now(), env = { ...process.env };
	delete env.JAVA_TOOL_OPTIONS;
	const p = spawn(cmd, args, { cwd, env });
	let dead = false;
	const k = setTimeout(() => { dead = true; p.kill("SIGKILL"); }, limit * 1000);
	p.stdout.pipe(f);
	let err = "";
	p.stderr.on("data", x => { err += x; });
	p.on("close", code => { clearTimeout(k); f.end(() => res({ code, dead, err: err.slice(-600), sec: (Date.now() - t0) / 1000 })); });
});
// 1 つ読むたびに全部品を調べる一覧。道具の側で、先頭の 500 個の部品だけ書き出している（古い記録が混ざっても同じになるよう、ここでも落とす）
const SLOW = /\.(EntityReferenceList|EntityDependentList|NextList|PreviousList)$/;
/** 出力を上から順に渡すと、比べるものだけ true を返す */
function filter() {
	let ent = "", num = 0;
	return k => {
		const e = k.slice(0, k.lastIndexOf("."));
		if (k !== "simTime" && e !== ent) { ent = e; num++; }
		return !(num > 500 && SLOW.test(k)) && !IGNORE.test(k);
	};
}
function parse(file) {
	const r = { trace: [], out: new Map(), order: [], events: 0, sec: 0, notes: [], dup: 0 };
	const keep = filter();
	for (const raw of readFileSync(file, "utf8").split("\n")) {
		const l = place(raw);
		if (l === "") continue;
		const i = l.indexOf("\t"), k = i < 0 ? l : l.slice(0, i), v = i < 0 ? "" : l.slice(i + 1);
		if (k.startsWith("#trace")) r.trace.push(l);
		else if (k === "#events") r.events = Number(v);
		else if (k === "#seconds") r.sec = Number(v);
		else if (k === "入力のエラー" || k === "実行の誤り") r.notes.push(l);
		else if (keep(k)) { let kk = k; while (r.out.has(kk)) { kk += "'"; r.dup++; } r.out.set(kk, v); r.order.push(kk); }
	}
	return r;
}
const cfgs = readdirSync(join(out, "models"), { recursive: true }).map(String).filter(f => f.endsWith(".cfg") && f.includes(only)).sort();
const rows = [];
const runTs = (cfg, ft) => run(process.execPath, ["--import", join(root, "node_modules/tsx/dist/loader.mjs"), join(root, "tools/verify/ts-trace.ts"), cfg], dirname(cfg), ft);
async function one(rel) {
	const cfg = join(out, "models", rel), name = rel.replace(/[/ ]/g, "_"), fj = join(out, name + ".java.txt"), ft = join(out, name + ".ts.txt");
	if (golden) {
		const g = golden[rel], ts = await runTs(cfg, ft), b = await digest(ft);
		const st = !g ? "答えが無い" : ts.dead ? "TSが時間切れ" : JSON.stringify(g) === JSON.stringify(b) ? "一致" : g.trace !== b.trace ? "事象が違う" : "出力が違う";
		rows.push({ name: rel, st, events: g?.events ?? 0, outputs: g?.outputs ?? 0 });
		console.log(`${st}\t${rel}\t事象 ${g?.events}/${b.events}\t出力 ${g?.outputs}/${b.outputs}`);
		return;
	}
	if (process.argv.includes("--collect")) { saved[rel] = await digest(fj); console.log(rel); return; }
	const jv = existsSync(fj + ".ok") ? { code: 0 } : await run("java", ["-Xmx2g", "-XX:+UnlockDiagnosticVMOptions", "-XX:-UseLibmIntrinsic", "-Djava.awt.headless=true", "-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-cp", `${J}:${jars}/*:${join(out, "cls")}`, "RefTrace", cfg], dirname(cfg), fj);
	if (jv.code === 0 && !jv.dead) writeFileSync(fj + ".ok", "");
	const ts = await runTs(cfg, ft);
	if (save && jv.code === 0 && !jv.dead) saved[rel] = await digest(fj);
	if (!jv.dead && !ts.dead && statSync(fj).size > 1e8) {  // 全部を読み込むとメモリーが足りない
		const g = await digest(fj), b = await digest(ft), st = JSON.stringify(g) === JSON.stringify(b) ? "一致" : g.trace !== b.trace ? "事象が違う" : "出力が違う";
		rows.push({ name: rel, st, events: g.events, outputs: g.outputs });
		console.log(`${st}\t${rel}\t事象 ${g.events}/${b.events}\t出力 ${g.outputs}/${b.outputs}（要約で比較）`);
		return;
	}
	const a = parse(fj), b = parse(ft), diff = [];
	for (const [k, v] of a.out) { const w = b.out.get(k); if (w === undefined) diff.push(`抜け ${k}\t${v}`); else if (w !== v) diff.push(`違う ${k}\t${v}\t${w}`); }
	for (const [k, v] of b.out) if (!a.out.has(k)) diff.push(`余り ${k}\t${v}`);
	const both = [...a.out].filter(([k, v]) => v.startsWith("誤り") && b.out.get(k)?.startsWith("誤り")).length;
	const trace = a.trace.length > 0 && a.trace.join() === b.trace.join(), order = a.order.join("\n") === b.order.join("\n");
	const st = jv.dead ? "本家が時間切れ" : ts.dead ? "TSが時間切れ" : a.out.size === 0 && a.notes.length === 0 ? "本家が動かない" : b.out.size === 0 && b.notes.length === 0 ? "TSが動かない"
		: a.notes.join() !== b.notes.join() ? "誤りが違う" : a.notes.length > 0 ? "両方とも誤り" : diff.length > 0 ? "出力が違う" : !trace ? "事象が違う" : !order ? "順番が違う" : "一致";
	const row = { name: rel, st, events: a.events, eventsTs: b.events, outputs: a.out.size, diff: diff.length, both, javaSec: a.sec, tsSec: b.sec, first: diff.slice(0, 3), notes: a.notes.concat(b.notes), err: ts.code ? ts.err : "" };
	rows.push(row);
	writeFileSync(join(out, name + ".diff.txt"), diff.join("\n"));
	console.log(`${st}\t${rel}\t事象 ${a.events}/${b.events}\t出力 ${a.out.size}\t違い ${diff.length}\t両方誤り ${both}\t${a.sec.toFixed(1)}s / ${b.sec.toFixed(1)}s`);
}
if (!golden && !process.argv.includes("--collect")) await new Promise((ok, ng) => { mkdirSync(join(out, "cls"), { recursive: true }); const env = { ...process.env }; delete env.JAVA_TOOL_OPTIONS; spawn("javac", ["-nowarn", "-encoding", "UTF-8", "-d", join(out, "cls"), "-cp", `${J}:${jars}/*`, join(root, "tools/verify/RefTrace.java")], { stdio: "inherit", env }).on("close", c => c ? ng(new Error("javac")) : ok()); });
const q = [...cfgs];
await Promise.all([...Array(jobs)].map(async () => { while (q.length) await one(q.shift()); }));
rows.sort((a, b) => a.name < b.name ? -1 : 1);
writeFileSync(join(out, "summary.json"), JSON.stringify(rows, null, "\t"));
const cnt = {};
for (const r of rows) cnt[r.st] = (cnt[r.st] ?? 0) + 1;
console.log("\n集計", cnt, "事象の合計", rows.reduce((s, r) => s + r.events, 0), "比べた出力", rows.reduce((s, r) => s + r.outputs, 0));
if (save) writeFileSync(resolve(save), JSON.stringify(Object.fromEntries(Object.entries(saved).sort(([a], [b]) => a < b ? -1 : 1)), null, "\t") + "\n");
if (rows.some(r => r.st !== "一致" && r.st !== "両方とも誤り")) process.exitCode = 1;
