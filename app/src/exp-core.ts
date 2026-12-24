/*
 * 実験の 1 回分を流す所（画面を使わないので、Web Worker からも、試験からも使える）。
 * 1 回ごとの結果は「案の番号」と「反復の番号」だけで決まる。どの Worker が、どの順番で流しても同じになる。
 */
import { Entity, InputAgent, JaamSimModel, KeywordIndex } from "../../src/jaamsim/internal.ts";
import type { RunListener } from "../../src/jaamsim/basicsim/RunListener.ts";
import { getOutputDef } from "../../src/jaamsim/input/OutputRegistry.ts";

/** 測るもの。perHour なら、測った時間で割って 1 時間あたりにする */
export interface Metric { ent: string; output: string; perHour?: boolean }
/** 入力を 1 つ変える */
export interface Setting { ent: string; key: string; value: string }
export interface ExpSpec {
	cfg: string;
	/** 測る長さと、測る前に流しておく長さ（時間） */
	hours: number;
	warmup: number;
	metrics: Metric[];
	/** 比べる案。案ごとに変える入力（空なら今のモデルのまま） */
	scenarios: Setting[][];
}
export interface Job { scenario: number; rep: number }
export interface RunResult extends Job { values: number[]; error: string | null; ms: number }

export class ExpRunner {
	private sm: JaamSimModel | null = null;
	private scenario = -1;

	/** readModel: 空のモデルに cfg の文字列を読み込む（ファイルの読み方は、動かす場所で違う） */
	constructor(readonly spec: ExpSpec, private readonly readModel: (sm: JaamSimModel, cfg: string) => void) {}

	private set(ent: Entity, key: string, value: string): void {
		InputAgent.apply(ent, KeywordIndex.formatInput(key, value));
	}

	/** 案のモデルを用意する（同じ案が続けば使い回す） */
	private prepare(scenario: number): JaamSimModel {
		if (this.sm !== null && this.scenario === scenario) return this.sm;
		this.sm = null;
		const sm = new JaamSimModel("experiment");
		sm.autoLoad();
		this.readModel(sm, this.spec.cfg);
		const sim = sm.getSimulation()!;
		this.set(sim, "RealTime", "FALSE");
		this.set(sim, "RunDuration", `${this.spec.hours} h`);
		this.set(sim, "InitializationDuration", `${this.spec.warmup} h`);
		for (const s of this.spec.scenarios[scenario]) {
			const e = sm.getNamedEntity(s.ent);
			if (e === null) throw new Error(`${s.ent}: not found`);
			this.set(e, s.key, s.value);
		}
		for (const e of sm.getClonesOfIterator(Entity)) if (!e.hasClone()) e.validate();
		this.sm = sm;
		this.scenario = scenario;
		return sm;
	}

	run(job: Job): RunResult {
		const t0 = performance.now(), done = (values: number[], error: string | null): RunResult => ({ ...job, values, error, ms: performance.now() - t0 });
		try {
			const sm = this.prepare(job.scenario);
			let error: unknown = null, values: number[] | null = null;
			const listener = {
				runEnded: () => {
					const now = sm.getSimTime();
					values = this.spec.metrics.map(m => {
						const e = sm.getNamedEntity(m.ent), v = e === null ? NaN : Number(getOutputDef(e.constructor as never, m.output)?.get(e, now));
						return m.perHour ? v / this.spec.hours : v;
					});
				},
				handleRuntimeError: (_m: unknown, t: unknown) => { error = t; },
			} as unknown as RunListener;
			sm.setReplicationNumber(job.rep);  // 乱数の列は、反復の番号で決まる
			sm.start(listener, null);
			if (error !== null) throw error;
			return values === null ? done([], "stopped before the end") : done(values, null);
		}
		catch (ex) {
			this.sm = null;  // 途中で止まったモデルは使い回さない
			return done([], ex instanceof Error ? ex.message : String(ex));
		}
	}
}

/** 変えられる設定（unit は値の後ろに付ける単位） */
export interface Param { id: string; label: string; ent: string; key: string; unit: string; now: string }

/** すぐ試せる比べ方。時間は2割の増減、個数は今から2つ増やすまで */
export function ideasOf(params: Param[], most = 4): { param: Param; values: number[] }[] {
	const short = (v: number) => Number(v.toPrecision(3)), ideas: { param: Param; values: number[] }[] = [];
	for (const param of params) {
		const now = Number(param.now);
		if (param.now.trim() === "" || !Number.isFinite(now) || now <= 0) continue;
		if (param.unit !== "") ideas.push({ param, values: [short(now * 0.8), now, short(now * 1.2)] });
		else if (Number.isInteger(now)) ideas.push({ param, values: [now, now + 1, now + 2] });
	}
	// 同じ部品ばかりにならないよう、部品ごとに1つ目を先に並べる
	const seen = new Set<string>(), first: typeof ideas = [], rest: typeof ideas = [];
	for (const i of ideas) { const e = i.param.id.split(".")[0]; (seen.has(e) ? rest : first).push(i); seen.add(e); }
	return [...first, ...rest].slice(0, most);
}
