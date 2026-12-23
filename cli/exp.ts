/* 実験: 乱数を変えて何回も流し、平均と 95% 信頼区間を出す。案も比べる。CPU のコアに分けて流す */
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { getOutputDef } from "../src/jaamsim/input/OutputRegistry.ts";
import { ExpRunner, type ExpSpec, type Job, type RunResult, type Setting } from "../app/src/exp-core.ts";
import { columnsOf, paramsOf, summary, type Column } from "../app/src/exp-plan.ts";
import { speak } from "../app/src/messages.ts";
import { installVfs, putUserFile } from "../app/src/vfs.ts";
import { part, textOf, type Model } from "./model.ts";
import { hint, UsageError } from "./text.ts";
import { parseTime } from "./value.ts";

const runner = (spec: ExpSpec, path: string) => new ExpRunner(spec, (sm, cfg) => { putUserFile(path, cfg); sm.configure(path); });

/** 別のスレッドで動く側 */
export function serve(): boolean {
	if (isMainThread || workerData?.jsim !== "exp") return false;
	installVfs();
	speak("ja");
	const r = runner(workerData.spec, workerData.path);
	parentPort!.on("message", (job: Job) => parentPort!.postMessage(r.run(job)));
	return true;
}

export function runAll(spec: ExpSpec, path: string, reps: number, jobs: number, tick: (n: number, all: number) => void): Promise<RunResult[]> {
	const todo: Job[] = spec.scenarios.flatMap((_, scenario) => Array.from({ length: reps }, (_x, i) => ({ scenario, rep: i + 1 }))), all = todo.length, done: RunResult[] = [];
	return new Promise((ok, fail) => {
		const crew = Array.from({ length: Math.min(jobs, all) }, () => new Worker(new URL(import.meta.url), { workerData: { jsim: "exp", spec, path } }));
		const next = (w: Worker) => { const j = todo.shift(); if (j !== undefined) w.postMessage(j); };
		for (const w of crew) {
			w.on("message", (r: RunResult) => {
				done.push(r);
				tick(done.length, all);
				if (done.length === all) { for (const x of crew) void x.terminate(); ok(done.sort((a, b) => a.scenario - b.scenario || a.rep - b.rep)); }
				else next(w);
			});
			w.on("error", fail);
			next(w);
		}
	});
}

/** 「部品.設定=値」を、実験で変える入力に直す。分布の中の値（部品.ServiceTime.Mode）も指せる */
export function setting(m: Model, id: string, value: string): Setting {
	const all = paramsOf(m.ops), p = all.find(x => x.id === id);
	if (p !== undefined) {
		if (/^[-+\d.eE]+$/.test(value)) return { ent: p.ent, key: p.key, value: `${value} ${p.unit}`.trim() };
		return { ent: p.ent, key: p.key, value };
	}
	const names = m.ops.visibleObjects().map(e => e.getName()).sort((a, b) => b.length - a.length), name = names.find(n => id.startsWith(n + "."));
	const key = name === undefined ? id.slice(id.lastIndexOf(".") + 1) : id.slice(name.length + 1), ent = part(m, name ?? id.slice(0, Math.max(0, id.lastIndexOf("."))));
	if (ent.getInput(key) === null) throw new UsageError(`変えられる設定に ${id} は無い${hint(id, all.map(x => x.id))}。一覧は jsim exp モデル --list`);
	const time = parseTime(value);
	if (time !== null && time.kind !== "const") throw new UsageError(`${id} に分布そのものは渡せない。分布の中の値で指す（例: ${id}.Mean）`);
	return { ent: ent.getName(), key, value };
}

/** 案を作る。--vary は値の全部の組み合わせ、--case は名前の付いた案 */
export function scenarios(m: Model, vary: string[], cases: string[]): { names: string[]; sets: Setting[][] } {
	let names = ["今のまま"], sets: Setting[][] = [[]];
	const split = (s: string): [string, string] => { const i = s.indexOf("="); if (i <= 0) throw new UsageError(`「部品.設定=値」の形で書く: ${s}`); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; };
	if (vary.length > 0) {
		let grid: { name: string[]; set: Setting[] }[] = [{ name: [], set: [] }];
		for (const v of vary) {
			const [id, list] = split(v), vals = list.split(/[,、]/).map(x => x.trim()).filter(x => x !== "");
			if (vals.length === 0) throw new UsageError(`値が無い: ${v}`);
			grid = grid.flatMap(g => vals.map(x => ({ name: [...g.name, `${id}=${x}`], set: [...g.set, setting(m, id, x)] })));
		}
		names = grid.map(g => g.name.join(" ")); sets = grid.map(g => g.set);
	}
	for (const c of cases) {
		const i = c.indexOf(":"), eq = c.indexOf("=");
		const name = i > 0 && i < eq ? c.slice(0, i).trim() : c, body = i > 0 && i < eq ? c.slice(i + 1) : c;
		names.push(name);
		sets.push(body.split(";").filter(x => x.trim() !== "").map(x => setting(m, ...split(x))));
	}
	if (sets.length > 200) throw new UsageError(`案が多すぎる（${sets.length} 通り。200 まで）`);
	return { names, sets };
}

/** 測る物。--metric 部品.出力 か 部品.出力/h（1 時間あたり） */
export function columns(m: Model, asked: string[]): Column[] {
	if (asked.length === 0) {
		const c = columnsOf(m.ops);
		if (c.length === 0) throw new UsageError("測る物が無い（シンク・キュー・プロセッサのどれかを置くか、--metric で指す）");
		return c;
	}
	return asked.map(a => {
		const rate = a.endsWith("/h"), id = rate ? a.slice(0, -2) : a, dot = id.lastIndexOf(".");
		if (dot <= 0) throw new UsageError(`--metric は「部品.出力」の形で書く: ${a}`);
		const ent = part(m, id.slice(0, dot)), key = id.slice(dot + 1);
		if (getOutputDef(ent.constructor as never, key) === null) throw new UsageError(`${ent.getName()} に「${key}」という出力は無い。一覧は jsim types 種類 で`);
		return { ent: ent.getName(), output: key, perHour: rate, label: a, digits: 2 };
	});
}

export interface Cell { mean: number; ci: number; /** 最初の案との差（同じ乱数どうしで引く）と、その 95% 信頼区間 */ diff?: { mean: number; ci: number; sure: boolean } }
export interface Table { names: string[]; columns: Column[]; cells: Cell[][]; errors: string[] }

export function tableOf(names: string[], cols: Column[], runs: RunResult[]): Table {
	const of = (s: number, c: number) => new Map(runs.filter(r => r.scenario === s && r.error === null).map(r => [r.rep, r.values[c] * (cols[c].percent ? 100 : 1)]));
	const cells = cols.map((_, c) => {
		const base = of(0, c);
		return names.map((_n, s): Cell => {
			const v = of(s, c), one = summary([...v.values()].filter(Number.isFinite));
			if (s === 0) return one;
			const d = summary([...v].filter(([rep]) => base.has(rep)).map(([rep, x]) => x - base.get(rep)!).filter(Number.isFinite));
			return { ...one, diff: { ...d, sure: Math.abs(d.mean) > d.ci && Number.isFinite(d.ci) } };
		});
	});
	return { names, columns: cols, cells, errors: [...new Set(runs.filter(r => r.error !== null).map(r => `${names[r.scenario]}: ${r.error}`))] };
}

export async function experiment(m: Model, o: { hours: number; warmup: number; reps: number; jobs: number | null; vary: string[]; cases: string[]; metrics: string[] }): Promise<Table & { jobs: number; seconds: number }> {
	const { names, sets } = scenarios(m, o.vary, o.cases), cols = columns(m, o.metrics), jobs = Math.max(1, Math.round(o.jobs ?? Math.max(1, availableParallelism() - 1))), t0 = performance.now(), tty = process.stderr.isTTY === true;
	const spec: ExpSpec = { cfg: textOf(m), hours: o.hours, warmup: o.warmup, metrics: cols.map(({ ent, output, perHour }) => ({ ent, output, perHour })), scenarios: sets };
	const runs = await runAll(spec, m.file, o.reps, jobs, (n, all) => { if (tty) process.stderr.write(`\r${n} / ${all} 回  `); });
	if (tty) process.stderr.write("\r\x1b[K");
	return { ...tableOf(names, cols, runs), jobs: Math.min(jobs, runs.length), seconds: (performance.now() - t0) / 1000 };
}
