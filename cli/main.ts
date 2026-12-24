/*
 * jsim のコマンド。モデル（.cfg）を作る・直す・調べる・流す・比べる・描く。
 * 終了コード: 0 = よし、1 = 直す所がある・モデルの誤り、2 = 使い方の誤り、3 = 流している途中の誤り、4 = ファイルの読み書き
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Entity } from "../src/jaamsim/internal.ts";
import { getOutputDefs } from "../src/jaamsim/input/OutputRegistry.ts";
import { CATALOG, type ObjDef } from "../app/src/catalog.ts";
import { paramsOf } from "../app/src/exp-plan.ts";
import { t } from "../app/src/i18n.ts";
import { basicLine, warehouse } from "../app/src/samples.ts";
import { fresh } from "../bin/fresh.mjs";
import { blockers, check, unread, type Issue } from "./check.ts";
import { experiment, serve, type Table } from "./exp.ts";
import { importShape } from "./import3d.ts";
import { blank, FileError, ModelError, open, part, readFile, save, write, type Model } from "./model.ts";
import { render, VIEWS } from "./render.ts";
import { reportHtml } from "../app/src/report/html.ts";
import { cells, flowOrder, HEAD, perHour, results, run, RunError, span, stateName, timeline, why, type Row } from "./run.ts";
import { Args, csv, hint, num, table, UsageError, type OptKind } from "./text.ts";
import { assign, assignment, shown } from "./value.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const say = (s: string) => { process.stdout.write(s + "\n"); };
const note = (s: string) => { process.stderr.write(s + "\n"); };
const json = (v: unknown) => say(JSON.stringify(v, null, 2));
const label = (id: string) => t(CATALOG.find(d => d.id === id)?.label ?? id);

interface Command { use: string; about: string; more?: string; opts: Record<string, OptKind>; go(a: Args): number | Promise<number> }

const RUN: Record<string, OptKind> = { hours: "num", warmup: "num", json: "flag" };
const EDIT: Record<string, OptKind> = { out: "text", json: "flag", "dry-run": "flag" };

function typeOf(name: string): ObjDef {
	const d = CATALOG.find(x => x.id === name || t(x.label) === name || x.cls === name || x.label === name);
	if (d === undefined || d.id === "shape") throw new UsageError(`部品の種類「${name}」は無い${hint(name, CATALOG.map(x => x.id))}。一覧は jsim types`);
	return d;
}
function pair(a: Args, n: string): [number, number] | null {
	const v = a.text(n);
	if (v === null) return null;
	const l = v.split(",").map(Number);
	if (l.length !== 2 || l.some(x => !Number.isFinite(x))) throw new UsageError(`--${n} は「x,y」（m）で書く: ${v}`);
	return l as [number, number];
}
const place = (m: Model, e: Entity) => { const [x, y] = m.ops.position(e); return `(${+x.toFixed(3)}, ${+y.toFixed(3)})`; };

/** 流す前に、足りない入力が無いかを確かめる */
function runnable(file: string): Model {
	const m = opened(file), l = blockers(m);
	if (l.length > 0) throw new ModelError(`${file} はまだ流せない\n${l.map(i => "  " + i.text).join("\n")}`);
	return m;
}
/** 画面（dist/app）の用意 */
function screen(): void {
	if (!fresh(ROOT, "dist/app/index.html", ["app", "src", "vendor", "resources", "vite.config.ts"], "画面")) throw new FileError("画面の組み立て（dist/app）が無い。npm install と npm run build をしてから");
}
/** 直した後に書いて、した事を出す */
function finish(m: Model, a: Args, done: string[]): number {
	const dry = a.has("dry-run"), path = dry ? null : save(m, a.text("out"));
	if (a.has("json")) json({ done, file: path });
	else {
		for (const d of done) say(d);
		say(dry ? "（--dry-run なので書いていない）" : `書いた: ${path}`);
		const left = blockers(m).length;
		if (left > 0) say(`流す前に直す所が、あと ${left} 件ある（jsim check）`);
	}
	return 0;
}
function opened(file: string): Model {
	const m = open(file), bad = unread(m);
	if (bad.length > 0) note(`注意: 読めない所があった（jsim check で詳しく）\n${bad.join("\n")}`);
	return m;
}
function connect(m: Model, from: string, to: string): string {
	const err = m.ops.connect(part(m, from), part(m, to));
	if (err !== null) throw new ModelError(`「${from}」→「${to}」はつなげない: ${err}`);
	return `${from} → ${to} をつないだ`;
}
function showRows(rows: Row[]): void {
	say(table(HEAD, rows.map(r => cells(r, label(r.type)))));
	const st = rows.filter(r => Object.keys(r.states).length > 0);
	if (st.length > 0) say("\n" + table(["部品", "時間の内訳"], st.map(r => [r.name, Object.entries(r.states).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${stateName(k)} ${(v * 100).toFixed(1)}%`).join("  ")])));
}
function showExperiment(x: Table): void {
	const one = (mean: number, ci: number, d: number, plus = false) => (Number.isFinite(mean) ? `${plus && mean >= 0 ? "+" : ""}${mean.toFixed(d)} ± ${Number.isFinite(ci) ? ci.toFixed(d) : "?"}` : "-");
	// 案が多い時は、案を縦に並べる
	const tall = x.names.length > 3;
	const cell = (c: number, s: number) => { const v = x.cells[c][s]; return one(v.mean, v.ci, x.columns[c].digits + 1) + (v.diff?.sure ? (v.diff.mean > 0 ? " ▲" : " ▼") : ""); };
	if (tall) say(table(["案", ...x.columns.map(c => c.label)], x.names.map((n, s) => [n, ...x.columns.map((_, c) => cell(c, s))])));
	else say(table(["測った物", ...x.names], x.columns.map((c, i) => [c.label, ...x.names.map((_, s) => cell(i, s))])));
	say(`\n  ± は平均の 95% 信頼区間。${x.names.length > 1 ? "▲▼ は、最初の案との差が偶然とは考えにくい物（同じ乱数どうしの差で判断）" : ""}`);
	if (x.names.length === 2) say("\n" + table(["最初の案との差", x.names[1]], x.columns.map((c, i) => { const d = x.cells[i][1].diff!; return [c.label, `${one(d.mean, d.ci, c.digits + 1, true)}  ${d.sure ? "差がある" : "差があるとは言えない"}`]; })));
	for (const e of x.errors) say(`誤り: ${e}`);
}

const COMMANDS: Record<string, Command> = {
	new: {
		use: "new <モデル.cfg> [--sample basic|warehouse] [--force]", about: "新しいモデルを作る（空か、見本から）", opts: { sample: "text", force: "flag", json: "flag" },
		go(a) {
			const [file] = a.need(["モデル.cfg"]), s = a.text("sample");
			if (existsSync(file) && !a.has("force")) throw new FileError(`${file} は既にある（--force で作り直す）`);
			if (s !== null && s !== "basic" && s !== "warehouse") throw new UsageError(`見本「${s}」は無い（basic・warehouse）`);
			const m = blank(file);
			if (s === "basic") basicLine(m.ops); else if (s === "warehouse") warehouse(m.ops);
			m.engine.setInput(m.engine.sm.getSimulation()!, "RunDuration", "8 h");
			const path = save(m, null);
			if (a.has("json")) json({ file: path, objects: m.ops.visibleObjects().length }); else say(`作った: ${path}（部品 ${m.ops.visibleObjects().length} 個、流す長さ 8 時間）`);
			return 0;
		},
	},
	info: {
		use: "info <モデル.cfg> [--json]", about: "部品・場所・設定・つなぎを一覧にする", opts: { json: "flag" },
		go(a) {
			const [file] = a.need(["モデル.cfg"]), m = opened(file);
			if (a.has("json")) { json(m.tools.describe()); return 0; }
			const all = flowOrder(m), sim = m.engine.sm.getSimulation()!, links = m.ops.links();
			say(`${basename(file)}: 部品 ${all.length} 個、つなぎ ${links.length} 本、流す長さ ${+(sim.getRunDuration() / 3600).toFixed(3)} 時間（ならし ${+(sim.getInitializationTime() / 3600).toFixed(3)} 時間）`);
			if (all.length === 0) return 0;
			say("\n" + table(["部品", "種類", "場所(m)", "設定", "送り先"], all.map(e => [e.getName(), label(m.ops.defOf(e)!.id), place(m, e),
				m.ops.defOf(e)!.props.map(p => [p.key, shown(m, e, p.key)]).filter(([, v]) => v !== "").map(([k, v]) => `${k}=${v}`).join("  "), links.filter(([x]) => x === e).map(([, y]) => y.getName()).join("、")])));
			return 0;
		},
	},
	check: {
		use: "check <モデル.cfg> [--strict] [--json]", about: "流す前の検査（足りない入力・つなぎ忘れ・出口に着かない・重なり）。誤りがあれば終了コード 1", more: "誤りは、直さないと流せない物。注意は、流せるが見直した方がよい物。--strict なら、注意だけでも終了コード 1。", opts: { strict: "flag", json: "flag" },
		go(a) {
			const [file] = a.need(["モデル.cfg"]), l = check(open(file)), bad = l.filter(i => i.level === "error").length;
			if (a.has("json")) json({ errors: bad, warnings: l.length - bad, issues: l });
			else { showIssues(l); say(l.length === 0 ? "直す所は無い" : `\n誤り ${bad} 件、注意 ${l.length - bad} 件`); }
			return bad > 0 || (a.has("strict") && l.length > 0) ? 1 : 0;
		},
	},
	run: {
		use: "run <モデル.cfg> [--hours 8] [--warmup 1] [--seed 1] [-o 結果.csv|.json] [--json]", about: "流して、部品ごとの結果を出す",
		more: "長さは、--hours → モデルの設定 → 8 時間の順に決める。--warmup の間は測らない。--seed を変えると、違う乱数で流す。", opts: { ...RUN, seed: "num", out: "text" },
		go(a) {
			const [file] = a.need(["モデル.cfg"]), out = a.text("out");
			if (out !== null && ![".csv", ".json"].includes(extname(out).toLowerCase())) throw new UsageError(`-o は .csv か .json: ${out}`);
			const m = runnable(file), s = span(m, a.num("hours", 0), a.num("warmup", 0)), seed = a.num("seed", 1), t0 = performance.now();
			if (seed !== null) m.engine.sm.setReplicationNumber(Math.round(seed));
			run(m, s);
			const rows = results(m), extra = m.engine.sm.getSimulation()!.getRunOutputStrings(m.engine.simTime()), rate = perHour(m, s);
			const all = { file: m.file, hours: s.hours, warmup: s.warmup, per_hour: rate, objects: rows, ...(extra.length > 0 ? { run_outputs: extra } : {}) };
			if (out !== null) write(out, out.toLowerCase().endsWith(".csv") ? csv(HEAD, rows.map(r => cells(r, label(r.type)))) : JSON.stringify(all, null, 2) + "\n");
			if (a.has("json")) { json(all); return 0; }
			say(`${basename(file)}: ${s.hours} 時間${s.warmup > 0 ? `（ほかに、測る前のならし ${s.warmup} 時間）` : ""}。出口に着いたのは 1 時間に ${num(rate, 1)} 個（計算 ${((performance.now() - t0) / 1000).toFixed(1)} 秒）\n`);
			showRows(rows);
			if (extra.length > 0) say("\nモデルで決めた出力（RunOutputList）\n" + extra.map(x => "  " + x).join("\n"));
			if (s.note !== null) say(`\n${s.note}`);
			if (out !== null) say(`\n書いた: ${resolve(out)}`);
			return 0;
		},
	},
	why: {
		use: "why <モデル.cfg> [--hours 8] [--warmup 1] [--json]", about: "流して、どこが詰まるか・なぜか・どう直すかを言う", opts: RUN,
		go(a) {
			const [file] = a.need(["モデル.cfg"]), m = runnable(file), s = span(m, a.num("hours", 0), a.num("warmup", 0)), w = why(m, s);
			if (a.has("json")) { json({ hours: s.hours, warmup: s.warmup, per_hour: w.perHour, findings: w.findings, objects: w.rows }); return 0; }
			say(`${basename(file)}: ${s.hours} 時間流して、出口に着いたのは 1 時間に ${num(w.perHour, 1)} 個\n`);
			for (const f of w.findings) say(`  ・${f.text}${f.advice !== undefined ? `\n      → ${f.advice}` : ""}`);
			if (s.note !== null) say(`\n${s.note}`);
			return 0;
		},
	},
	report: {
		use: "report <モデル.cfg> [-o 報告書.html] [--title 題名] [--hours 8] [--warmup 1] [--no-picture]", about: "流した結果を、人に見せる 1 枚の HTML にする",
		more: "出来高・分かったことと直し方・3D の絵・設備の時間の使い方・待ちの動き・部品ごとの表が入る。1 つのファイルだけで開け、印刷もできる。\n  絵を描くブラウザが無い時は、--no-picture を付ける。", opts: { ...RUN, out: "text", title: "text", "no-picture": "flag" },
		async go(a) {
			const [file] = a.need(["モデル.cfg"]), out = a.text("out") ?? file.replace(/\.cfg$/i, "") + ".html", title = a.text("title") ?? basename(file).replace(/\.cfg$/i, "");
			let picture: string | null = null;
			if (resolve(out) === resolve(file)) throw new UsageError("-o がモデルと同じ名前");
			if (!a.has("no-picture")) {
				screen();
				const dir = mkdtempSync(join(tmpdir(), "jsim-")), shot = join(dir, "iso.jpg");
				try {
					await render(runnable(file), join(ROOT, "dist/app"), { shots: [{ view: "iso", out: shot }], at: null, size: [1600, 900], labels: true });
					picture = `data:image/jpeg;base64,${readFileSync(shot).toString("base64")}`;
				}
				finally { rmSync(dir, { recursive: true, force: true }); }
			}
			const m = runnable(file), s = span(m, a.num("hours", 0), a.num("warmup", 0)), w = why(m, s);
			write(out, reportHtml({ title, made: new Date(), span: s, ...w, picture, label }));
			if (a.has("json")) json({ out: resolve(out), hours: s.hours, warmup: s.warmup, per_hour: w.perHour, findings: w.findings });
			else say(`書いた: ${resolve(out)}`);
			if (s.note !== null) note(s.note);
			return 0;
		},
	},
	timeline: {
		use: "timeline <モデル.cfg> [部品...] [--every 0.5] [--hours 8] [--warmup 1] [-o 表.csv] [--json]", about: "時間ごとの、待ちの長さと部品の状態を並べる", more: "--every は時間（0.1 なら 6 分ごと）。省くと 20 等分。", opts: { ...RUN, every: "num", out: "text" },
		go(a) {
			const [file, ...only] = a.need(["モデル.cfg"], true), m = runnable(file), s = span(m, a.num("hours", 0), a.num("warmup", 0)), every = a.num("every");
			if (every !== null && every <= 0) throw new UsageError("--every は 0 より大きくする");
			const x = timeline(m, s, every ?? s.hours / 20, only), rows = x.rows.map(r => r.map(String)), out = a.text("out");
			if (out !== null) write(out, csv(x.head, rows));
			if (a.has("json")) json(x.rows.map(r => Object.fromEntries(x.head.map((h, i) => [h, r[i]]))));
			else if (out !== null) say(`書いた: ${resolve(out)}（${rows.length} 行）`);
			else say(table(x.head, rows));
			return 0;
		},
	},
	exp: {
		use: "exp <モデル.cfg> [--reps 20] [--hours 8] [--warmup 1] [--vary 部品.設定=値,値,...]... [--case \"名前: 部品.設定=値; ...\"]... [--metric 部品.出力[/h]]... [--jobs 数] [-o 表.csv] [--json]",
		about: "乱数を変えて何回も流し、平均と 95% 信頼区間を出す。案も比べる",
		more: "--vary を重ねると、全部の組み合わせを流す。--case は、今のままと比べる案。\n分布の中の値も変えられる（例: プロセッサ1.ServiceTime.Mode=8,10,12）。変えられる物の一覧は --list。\n結果は、使うコアの数（--jobs）によらず同じになる。",
		opts: { ...RUN, reps: "num", vary: "list", case: "list", metric: "list", jobs: "num", out: "text", list: "flag" },
		async go(a) {
			const [file] = a.need(["モデル.cfg"]), m = runnable(file);
			if (a.has("list")) {
				const l = paramsOf(m.ops);
				if (a.has("json")) json(l.map(p => ({ id: p.id, unit: p.unit, now: p.now }))); else say(table(["設定", "今の値", "単位", "意味"], l.map(p => [p.id, p.now, p.unit, p.label])));
				return 0;
			}
			const reps = Math.round(a.num("reps", 2) ?? 20), s = span(m, a.num("hours", 0), a.num("warmup", 0) ?? 1), out = a.text("out");
			const x = await experiment(m, { hours: s.hours, warmup: s.warmup, reps, jobs: a.num("jobs", 1), vary: a.list("vary"), cases: a.list("case"), metrics: a.list("metric") });
			if (out !== null) write(out, csv(["案", ...x.columns.flatMap(c => [c.label, "±"])], x.names.map((n, i) => [n, ...x.columns.flatMap((_, c) => [String(x.cells[c][i].mean), String(x.cells[c][i].ci)])])));
			if (a.has("json")) json({ hours: s.hours, warmup: s.warmup, replications: reps, scenarios: x.names, rows: x.columns.map((c, i) => ({ name: c.label, object: c.ent, output: c.output, per_hour: c.perHour === true, values: x.cells[i] })), errors: x.errors });
			else {
				say(`${basename(file)}: ${x.names.length} 案 × ${reps} 回、${s.hours} 時間ずつ（ならし ${s.warmup} 時間）。${x.jobs} 並列で ${x.seconds.toFixed(1)} 秒\n`);
				showExperiment(x);
				if (out !== null) say(`\n書いた: ${resolve(out)}`);
			}
			return x.errors.length > 0 ? 3 : 0;
		},
	},
	add: {
		use: "add <モデル.cfg> <種類> [名前] [--at x,y] [--rot 度] [--from 部品]... [--to 部品]... [--set 設定=値]...", about: "部品を置く（つなぎと設定も一緒にできる）", more: "種類は jsim types で。--at を省くと、いまの部品の右に置く。", opts: { ...EDIT, at: "text", rot: "num", from: "list", to: "list", set: "list" },
		go(a) {
			const [file, type, name] = a.need(["モデル.cfg", "種類"], true);
			if (a.rest.length > 3) throw new UsageError(`余分な引数: ${a.rest.slice(3).join(" ")}`);
			const m = opened(file), def = typeOf(type), all = m.ops.visibleObjects();
			const [x, y] = pair(a, "at") ?? (all.length === 0 ? [0, 0] : [Math.ceil(Math.max(...all.map(e => m.ops.position(e)[0] + e.getSize().x / 2)) + def.size[0] / 2 + 1), 0]);
			const e = m.ops.place(def.id, x, y);
			if (name !== undefined) { const err = m.ops.rename(e, name); if (err !== null) throw new UsageError(`名前「${name}」は付けられない: ${err}`); }
			const rot = a.num("rot");
			if (rot !== null) m.ops.rotate(e, rot);
			const done = [`「${e.getName()}」（${t(def.label)}）を ${place(m, e)} に置いた`];
			for (const f of a.list("from")) done.push(connect(m, f, e.getName()));
			for (const g of a.list("to")) done.push(connect(m, e.getName(), g));
			for (const s of a.list("set")) {
				const i = s.indexOf("=");
				if (i <= 0) throw new UsageError(`--set は「設定=値」の形で書く: ${s}`);
				done.push(`${s.slice(0, i)} = ${assign(m, e, s.slice(0, i).trim(), s.slice(i + 1).trim())}`);
			}
			return finish(m, a, done);
		},
	},
	set: {
		use: "set <モデル.cfg> <部品.設定=値>...", about: "設定を変える", more: "時間の欄は「10 s」「exp 6 s」「tri 8 10 14 s」「uniform 5 9 min」のように書ける。ほかは .cfg の { } の中と同じ書き方。\n流す長さは「Simulation.RunDuration=8 h」で変える。", opts: EDIT,
		go(a) {
			const [file, ...l] = a.need(["モデル.cfg", "部品.設定=値"], true), m = opened(file);
			return finish(m, a, l.map(x => { const { ent, key, value } = assignment(m, x), old = shown(m, ent, key); return `${ent.getName()}.${key}: ${old || "（空）"} → ${assign(m, ent, key, value) || "（空）"}`; }));
		},
	},
	get: {
		use: "get <モデル.cfg> <部品> [設定] [--all] [--json]", about: "部品の設定を読む（--all で、既定のままの物も全部）", opts: { all: "flag", json: "flag" },
		go(a) {
			const l = a.need(["モデル.cfg", "部品"], true), m = opened(l[0]), e = part(m, l[1]);
			if (l.length > 3) throw new UsageError(`余分な引数: ${l.slice(3).join(" ")}`);
			if (l[2] !== undefined) {
				if (e.getInput(l[2]) === null) throw new UsageError(`${l[1]} に「${l[2]}」という設定は無い${hint(l[2], e.getEditableInputs().map(i => i.getKeyword()))}`);
				const v = shown(m, e, l[2]);
				if (a.has("json")) json(v); else say(v);
				return 0;
			}
			const main = new Set(m.ops.defOf(e as never)?.props.map(p => p.key)), rows = e.getEditableInputs().filter(i => a.has("all") || main.has(i.getKeyword()) || !i.isDefault()).map(i => [i.getKeyword(), shown(m, e, i.getKeyword())]);
			if (a.has("json")) json(Object.fromEntries(rows)); else say(table(["設定", "値"], rows));
			return 0;
		},
	},
	connect: {
		use: "connect <モデル.cfg> <部品> <部品> [部品...]", about: "部品をつなぐ（並べた順に、次々と）", opts: EDIT,
		go(a) { const [file, ...l] = a.need(["モデル.cfg", "送る部品", "受ける部品"], true), m = opened(file); return finish(m, a, l.slice(1).map((to, i) => connect(m, l[i], to))); },
	},
	disconnect: {
		use: "disconnect <モデル.cfg> <送る部品> <受ける部品>", about: "つなぎを外す", opts: EDIT,
		go(a) {
			const [file, x, y] = a.need(["モデル.cfg", "送る部品", "受ける部品"]), m = opened(file), p = part(m, x), q = part(m, y);
			if (!m.ops.links().some(([i, j]) => i === p && j === q)) throw new UsageError(`「${x}」と「${y}」はつながっていない`);
			m.ops.disconnect(p, q);
			return finish(m, a, [`${x} → ${y} を外した`]);
		},
	},
	move: {
		use: "move <モデル.cfg> <部品> <x,y> [--rot 度]", about: "部品を動かす・回す", opts: { ...EDIT, rot: "num" },
		go(a) {
			const [file, n, to] = a.need(["モデル.cfg", "部品", "x,y"]), m = opened(file), e = part(m, n), [x, y] = to.split(",").map(Number);
			if (!Number.isFinite(x) || !Number.isFinite(y)) throw new UsageError(`場所は「x,y」（m）で書く: ${to}`);
			m.ops.move(e, x, y);
			const rot = a.num("rot");
			if (rot !== null) m.ops.rotate(e, rot);
			return finish(m, a, [`「${n}」を ${place(m, e)}、向き ${m.ops.rotation(e)}° にした`]);
		},
	},
	rename: {
		use: "rename <モデル.cfg> <部品> <新しい名前>", about: "名前を変える（つなぎはそのまま）", opts: EDIT,
		go(a) { const [file, n, to] = a.need(["モデル.cfg", "部品", "新しい名前"]), m = opened(file), err = m.ops.rename(part(m, n), to); if (err !== null) throw new UsageError(err); return finish(m, a, [`「${n}」を「${to}」にした`]); },
	},
	rm: {
		use: "rm <モデル.cfg> <部品>...", about: "部品を消す（つなぎも外れる）", opts: EDIT,
		go(a) { const [file, ...l] = a.need(["モデル.cfg", "部品"], true), m = opened(file); return finish(m, a, l.map(n => { m.ops.remove(part(m, n)); return `「${n}」を消した`; })); },
	},
	edit: {
		use: "edit <モデル.cfg> <手順.json|->", about: "いくつもの直しを 1 回でする（どれかが誤りなら、何も書かない）",
		more: "手順は [{\"tool\":\"place_object\",\"input\":{\"type\":\"processor\",\"name\":\"検品\",\"x\":1,\"y\":2}}, ...]。画面の AI と同じ道具で、\nplace_object・move_object・rename_object・delete_object・connect・disconnect・set_time・set_property が使える。\n「-」なら標準入力から読む。", opts: EDIT,
		async go(a) {
			const [file, from] = a.need(["モデル.cfg", "手順.json"]), text = from === "-" ? readFileSync(0, "utf8") : readFile(from), m = opened(file);
			let steps: unknown;
			try { steps = JSON.parse(text); } catch (ex) { throw new UsageError(`手順が JSON として読めない: ${(ex as Error).message}`); }
			if (!Array.isArray(steps) || steps.length === 0) throw new UsageError("手順は、1 つ以上の並び（[ ... ]）で書く");
			const done: string[] = [];
			for (const [i, s] of steps.entries()) {
				const r = await m.tools.run("edit_model", { steps: [s] });
				if (r.isError) throw new ModelError(`${i + 1} 番目の手順が誤り。何も書かなかった\n  ${r.text.replace(/^1\. (誤り: )?/, "")}`);
				done.push(r.text.replace(/^1\. /, ""));
			}
			return finish(m, a, done);
		},
	},
	import: {
		use: "import <モデル.cfg> <形.step|.iges|.brep|.stl|.obj|.gltf|.glb> [--onto 部品 | --at x,y] [--unit mm|cm|m|in] [--up y|z]", about: "3D データを、設備として置く・部品の見た目にする", more: "STEP・IGES は単位が中に書いてある。STL・OBJ は mm とみなす（--unit で変える）。glTF は貼った絵（色・凹凸・ざらつき・金属）も入る。形は .cfg の中に入る。", opts: { ...EDIT, onto: "text", at: "text", unit: "text", up: "text" },
		async go(a) {
			const [file, shape] = a.need(["モデル.cfg", "形のファイル"]), m = opened(file), onto = a.text("onto");
			if (onto !== null && a.has("at")) throw new UsageError("--onto と --at は、どちらか片方");
			const got = await importShape(m, shape, a.text("unit"), a.text("up"), createRequire(import.meta.url)), e = onto === null ? m.ops.placeShape(got.asset, ...(pair(a, "at") ?? [0, 0])) : part(m, onto);
			if (onto !== null) m.ops.setShape(e, got.asset);
			return finish(m, a, [`${basename(shape)}（${got.size.map(v => v.toFixed(3)).join(" × ")} m、三角形 ${got.triangles} 枚）を${onto === null ? `「${e.getName()}」として ${place(m, e)} に置いた` : `「${onto}」の見た目にした`}`, ...got.notes]);
		},
	},
	render: {
		use: `render <モデル.cfg> [視点,視点,...] [-o 絵.png] [--at 時間] [--size 1600x900] [--no-labels]`, about: "3D の絵を撮る", more: `視点は ${Object.keys(VIEWS).join("・")}・walk（中に立って見る）。既定は iso。--at 2 なら、2 時間流した所を撮る。`, opts: { out: "text", at: "num", size: "text", "no-labels": "flag", json: "flag" },
		async go(a) {
			const l = a.need(["モデル.cfg"], true), m = opened(l[0]), views = (l[1] ?? "iso").split(","), size = (a.text("size") ?? "1600x900").split("x").map(Number) as [number, number];
			if (l.length > 2) throw new UsageError(`余分な引数: ${l.slice(2).join(" ")}`);
			if (size.length !== 2 || size.some(v => !(v >= 100 && v <= 8000))) throw new UsageError(`--size は「幅x高さ」（100〜8000）で書く: ${a.text("size")}`);
			const base = a.text("out") ?? l[0].replace(/\.cfg$/i, "") + ".png", stem = base.replace(/\.png$/i, "");
			const shots = views.map(view => ({ view, out: resolve(views.length === 1 && a.has("out") ? base : `${stem}_${view}.png`) }));
			screen();
			await render(m, join(ROOT, "dist/app"), { shots, at: a.num("at", 0), size, labels: !a.has("no-labels") });
			if (a.has("json")) json(shots); else for (const s of shots) say(`書いた: ${s.out}`);
			return 0;
		},
	},
	diff: {
		use: "diff <前.cfg> <後.cfg> [--json]", about: "2 つのモデルの違い（部品・場所・設定・つなぎ）。違いがあれば終了コード 1", opts: { json: "flag" },
		go(a) {
			const [x, y] = a.need(["前.cfg", "後.cfg"]).map(open), all = (m: Model) => new Map(m.ops.visibleObjects().map(e => [e.getName(), e])), p = all(x), q = all(y), out: { kind: string; name: string; text: string }[] = [];
			const add = (kind: string, name: string, text: string) => out.push({ kind, name, text });
			for (const [n, e] of p) if (!q.has(n)) add("removed", n, `- ${n}（${label(x.ops.defOf(e)!.id)}）`);
			for (const [n, e] of q) if (!p.has(n)) add("added", n, `+ ${n}（${label(y.ops.defOf(e)!.id)}）`);
			for (const [n, e] of p) {
				const f = q.get(n);
				if (f === undefined) continue;
				if (place(x, e) !== place(y, f)) add("moved", n, `~ ${n}: 場所 ${place(x, e)} → ${place(y, f)}`);
				const links = new Set(["NextComponent", "NextComponentList", "WaitQueue", "WaitQueueList", "Position"]), props = new Set(x.ops.defOf(e)!.props.map(v => v.key));
				for (const k of new Set([...e.getEditableInputs(), ...f.getEditableInputs()].map(i => i.getKeyword()))) {
					if (links.has(k) || e.getInput(k) === null || f.getInput(k) === null) continue;
					const u = shown(x, e, k), v = shown(y, f, k);
					if (u !== v && (props.has(k) || !(e.getInput(k)!.isDefault() && f.getInput(k)!.isDefault()))) add("changed", n, `~ ${n}.${k}: ${u || "（空）"} → ${v || "（空）"}`);
				}
			}
			const arrows = (m: Model) => new Set(m.ops.links().map(([i, j]) => `${i.getName()} → ${j.getName()}`)), u = arrows(x), v = arrows(y);
			for (const l of u) if (!v.has(l)) add("disconnected", l, `- つなぎ ${l}`);
			for (const l of v) if (!u.has(l)) add("connected", l, `+ つなぎ ${l}`);
			if (a.has("json")) json(out); else say(out.length === 0 ? "違いは無い" : out.map(o => o.text).join("\n"));
			return out.length > 0 ? 1 : 0;
		},
	},
	types: {
		use: "types [種類] [--all] [--json]", about: "置ける部品の種類。種類を渡すと、設定と出力の一覧", opts: { all: "flag", json: "flag" },
		go(a) {
			const [name] = a.need([], true);
			if (name === undefined) {
				const l = CATALOG.filter(d => (a.has("all") || !d.hidden) && d.id !== "shape");
				if (a.has("json")) json(l.map(d => ({ id: d.id, label: t(d.label), jaamsim: d.cls, size: d.size, properties: d.props.map(p => p.key) })));
				else say(table(["種類", "名前", "JaamSim", "主な設定"], l.map(d => [d.id, t(d.label), d.cls, d.props.map(p => p.key).join("、")])));
				return 0;
			}
			const def = typeOf(name), m = blank("types.cfg"), e = m.ops.place(def.id, 0, 0), main = new Map(def.props.map(p => [p.key, t(p.label)])), inputs = e.getEditableInputs().filter(i => a.has("all") || main.has(i.getKeyword()));
			const outs = getOutputDefs(e.constructor as never).map(o => o.name).filter(o => a.has("all") || def.stats.some(s => s.output === o)), known = new Map(def.stats.map(s => [s.output, t(s.label)]));
			if (a.has("json")) { json({ id: def.id, label: t(def.label), jaamsim: def.cls, inputs: inputs.map(i => ({ key: i.getKeyword(), label: main.get(i.getKeyword()), default: i.getDefaultString(m.engine.sm) })), outputs: outs }); return 0; }
			say(`${def.id}（${t(def.label)}。JaamSim の ${def.cls}）\n`);
			say(inputs.length > 0 ? table(["設定", "意味", "既定"], inputs.map(i => [i.getKeyword(), main.get(i.getKeyword()) ?? "", i.getDefaultString(m.engine.sm).trim()])) : "  主な設定は無い");
			if (outs.length > 0) say("\n" + table(["出力", "意味"], outs.map(o => [o, known.get(o) ?? ""])));
			if (!a.has("all")) say("\n  全部を見るには --all");
			return 0;
		},
	},
	open: {
		use: "open [モデル.cfg]", about: "画面で開く", opts: {},
		go(a) {
			const l = a.need([], true);
			if (l[0] !== undefined) readFile(l[0]);
			screen();
			// 入れたアプリのコマンドなら、そのアプリ自身が画面
			const own = process.versions.electron !== undefined, { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
			const electron = own ? process.execPath : join(ROOT, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : "electron");
			if (!existsSync(electron)) throw new FileError("画面の部品がそろっていない。npm install をしてから");
			spawn(electron, [...(own ? [] : [ROOT]), ...l.slice(0, 1).map(f => resolve(f))], { detached: true, stdio: "ignore", env }).unref();
			return 0;
		},
	},
};

function showIssues(l: Issue[]): void {
	for (const level of ["error", "warning"] as const) for (const i of l.filter(x => x.level === level)) say(`  ${level === "error" ? "誤り" : "注意"}  ${i.text}`);
}

const GROUPS: [string, string[]][] = [["よく使う", ["new", "info", "check", "run", "why", "exp", "report", "render", "open"]], ["直す", ["add", "set", "get", "connect", "disconnect", "move", "rename", "rm", "edit", "import"]], ["詳しく見る", ["timeline", "diff", "types"]]];
function help(): string {
	return "jsim — 物流・生産のシミュレーションを、コマンドで作る・直す・流す・比べる\n\n" + GROUPS.map(([g, l]) => `${g}:\n` + table2(l.map(n => [n, COMMANDS[n].about]))).join("\n\n")
		+ "\n\n  jsim <命令> --help で、使い方の詳しい説明。\n  どの命令も --json で、機械が読む形になる（open のほか）。直す命令は、-o で別のファイルに、--dry-run で書かずに試せる。\n  上書きする前の中身は「モデル.cfg.bak」に残る。\n  終了コード: 0 = よし、1 = 直す所がある・モデルの誤り、2 = 使い方の誤り、3 = 流している途中の誤り、4 = ファイルの読み書き";
}
const table2 = (rows: string[][]) => rows.map(([n, s]) => `  ${n.padEnd(11)} ${s}`).join("\n");

async function main(argv: string[]): Promise<number> {
	const [name, ...rest] = argv;
	if (name === undefined || ["help", "--help", "-h"].includes(name)) {
		if (rest[0] !== undefined && rest[0] in COMMANDS) return main([rest[0], "--help"]);
		say(help());
		return name === undefined ? 2 : 0;
	}
	if (name === "--version") { say(String((createRequire(import.meta.url)(join(ROOT, "package.json")) as { version: string }).version)); return 0; }
	const c = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
	if (c === undefined) throw new UsageError(`知らない命令: ${name}${hint(name, Object.keys(COMMANDS))}。一覧は jsim --help`);
	if (rest.some(x => x === "--help" || x === "-h")) { say(`jsim ${c.use}\n\n  ${c.about}${c.more !== undefined ? "\n  " + c.more.replace(/\n/g, "\n  ") : ""}`); return 0; }
	try { return await c.go(new Args(rest, c.opts)); }
	catch (ex) { if (ex instanceof UsageError) ex.message += `\n使い方: jsim ${c.use}`; throw ex; }
}

if (!serve()) {
	process.stdout.on("error", ex => { if ((ex as { code?: string }).code === "EPIPE") process.exit(0); });
	main(process.argv.slice(2)).then(code => { process.exitCode = code; }, ex => {
		const code = ex instanceof UsageError ? 2 : ex instanceof ModelError ? 1 : ex instanceof RunError ? 3 : ex instanceof FileError ? 4 : 3;
		note(`誤り: ${ex instanceof Error ? (code === 3 && !(ex instanceof RunError) ? ex.stack : ex.message) : String(ex)}`);
		process.exitCode = code;
	});
}
