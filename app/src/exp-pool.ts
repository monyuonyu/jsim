/*
 * 実験の仕事を、いくつもの Web Worker（CPU のコア）に配る。
 * 終わった Worker に次の仕事を渡すので、重い案と軽い案が混ざっていても手が空かない。
 */
import { ExpRunner, type ExpSpec, type Job, type RunResult } from "./exp-core.ts";
import { getLang } from "./i18n.ts";
import { putUserFile } from "./vfs.ts";

export interface PoolRun { done: Promise<RunResult[]>; stop(): void; workers: number }

export function runExperiment(spec: ExpSpec, reps: number, want: number, onResult: (r: RunResult, n: number, all: number) => void): PoolRun {
	const jobs: Job[] = [];
	// 案ごとにまとめて並べる（同じ案が続くと、モデルの読み直しが減る）
	for (let scenario = 0; scenario < spec.scenarios.length; scenario++)
		for (let rep = 1; rep <= reps; rep++) jobs.push({ scenario, rep });
	const all = jobs.length, results: RunResult[] = [], n = Math.max(1, Math.min(want, all));
	let stopped = false, workers: Worker[] = [], finish!: () => void;
	const done = new Promise<RunResult[]>(ok => { finish = () => { for (const w of workers) w.terminate(); ok(results); }; });
	const got = (r: RunResult) => { results.push(r); onResult(r, results.length, all); };

	/** Worker が使えない所では、画面と同じスレッドで 1 回ずつ流す */
	const alone = async () => {
		const runner = new ExpRunner(spec, (sm, cfg) => { putUserFile("/model/experiment.cfg", cfg); sm.configure("/model/experiment.cfg"); });
		while (!stopped && jobs.length > 0) { got(runner.run(jobs.shift()!)); await new Promise(ok => setTimeout(ok)); }
		finish();
	};
	try {
		let fellBack = false;
		for (let i = 0; i < n; i++) {
			const w = new Worker(new URL("./exp-worker.ts", import.meta.url), { type: "module", name: getLang() });
			let cur: Job | null = null;
			const next = () => { cur = stopped ? null : jobs.shift() ?? null; if (cur !== null) w.postMessage({ job: cur }); else if (results.length === all) finish(); };
			w.onmessage = (ev: MessageEvent<RunResult>) => { got(ev.data); next(); };
			w.onerror = ev => {
				if (stopped) return;
				if (cur !== null) jobs.unshift(cur);
				cur = null;
				w.terminate();
				workers = workers.filter(x => x !== w);
				console.warn("worker:", ev.message);
				if (workers.length === 0 && !fellBack) { fellBack = true; void alone(); }
			};
			w.postMessage({ spec });
			workers.push(w);
			next();
		}
	}
	catch { workers = []; void alone(); }
	return { done, workers: Math.max(1, workers.length), stop: () => { stopped = true; finish(); } };
}
