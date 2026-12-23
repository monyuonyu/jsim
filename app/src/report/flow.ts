/* 流す・結果をまとめる・詰まりの原因を調べる。画面（app/）とコマンド（cli/）の両方から使う */
import type { DisplayEntity, Entity } from "../../../src/jaamsim/internal.ts";
import { getOutputDef } from "../../../src/jaamsim/input/OutputRegistry.ts";
import type { Engine } from "../engine.ts";
import { t } from "../i18n.ts";
import type { ModelOps } from "../model.ts";

export interface Model { engine: Engine; ops: ModelOps }

/** 流している途中の誤り（終了コード 3） */
export class RunError extends Error {}

const YEAR = 365 * 24;   // JaamSim の既定の長さ（時間）。この値のままなら「決めていない」とみなす
export const DEFAULT_HOURS = 8;

export function output(ent: Entity | null, name: string, now: number): unknown {
	if (ent === null) return undefined;
	try { return getOutputDef(ent.constructor as never, name)?.get(ent, now); } catch { return undefined; }
}
export function value(ent: Entity | null, name: string, now: number): number | null {
	const v = output(ent, name, now);
	return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** chosen: 長さが決めてあった（既定の 8 時間ではない） */
export interface Span { hours: number; warmup: number; chosen: boolean }

/** 流す長さを決める。指定 → モデルの設定 → 8 時間 */
export function span(m: Model, hours: number | null, warmup: number | null): Span {
	const sim = m.engine.sm.getSimulation()!, own = sim.getRunDuration() / 3600, set = own < YEAR * 0.999;
	const s = { hours: hours ?? (set ? own : DEFAULT_HOURS), warmup: warmup ?? sim.getInitializationTime() / 3600, chosen: hours !== null || set };
	m.engine.setInput(sim, "RunDuration", `${s.hours} h`);
	m.engine.setInput(sim, "InitializationDuration", `${s.warmup} h`);
	return s;
}

/** 最後まで流す。marks（測り始めからの時間の割合 0〜1）の所で look を呼ぶ。tell には、進み（0〜1）をこまめに知らせる */
export function run(m: Model, s: Span, marks: number[] = [], look: (hours: number) => void = () => {}, tell: (done: number) => void = () => {}): void {
	const { engine } = m, all = (s.hours + s.warmup) * 3600, stops = marks.map(k => (s.warmup + s.hours * k) * 3600);
	let step = all / 200;
	for (let now = 0, i = 0; engine.state !== "ended" && now < all;) {
		const next = Math.min(all, stops[i] ?? all, now + step), from = performance.now();
		const err = engine.advanceTo(next);
		if (err !== null) throw new RunError(err);
		const ms = performance.now() - from;
		step *= ms < 40 ? 2 : ms > 400 ? 0.5 : 1;
		now = next;
		while (i < stops.length && stops[i] <= now) { look(now / 3600 - s.warmup); i++; }
		tell(now / all);
	}
}

export interface Row {
	name: string; type: string;
	in: number | null; out: number | null; content: number | null;
	average: number | null; maximum: number | null; wait_s: number | null;
	utilization: number | null; states: Record<string, number>;
}

/** 稼働率と時間の内訳に意味のある種類（コンベヤや出入り口は、ただ物があるかどうかになる） */
const STATIONS = new Set(["processor", "entproc", "combine", "pack", "unpack", "assemble", "resource"]);

/** 品物の流れの順に並べる（出どころから近い順） */
export function flowOrder(m: Model): DisplayEntity[] {
	const all = m.ops.visibleObjects(), links = m.ops.links(), order = new Set<Entity>(all.filter(e => m.ops.defOf(e)!.id === "source"));
	for (const e of order) for (const [a, b] of links) if (a === e) order.add(b);
	return [...order, ...all.filter(e => !order.has(e))] as DisplayEntity[];
}

/** 部品ごとの結果。作業台の前の列（見えない待ち行列）は、作業台の行に入れる */
export function results(m: Model): Row[] {
	const now = m.engine.simTime();
	return flowOrder(m).filter(e => m.ops.defOf(e)!.stats.length > 0).map(e => {
		const def = m.ops.defOf(e)!, q = m.ops.innerQueue(e), line = output(e, "QueueLengthAverage", now) !== undefined ? e : q;
		const times = output(e, "StateTimes", now), states: Record<string, number> = {};
		if (times instanceof Map && STATIONS.has(def.id)) {
			const sum = [...times.values()].reduce((a: number, b: number) => a + b, 0);
			if (sum > 0) for (const [k, v] of times) if (v > 0) states[k] = v / sum;
		}
		return {
			name: e.getName(), type: def.id,
			in: def.id === "source" ? null : value(e, "NumberAdded", now),
			out: def.id === "sink" ? null : value(e, "NumberProcessed", now),
			content: value(e, "QueueLength", now) ?? value(e, "NumberInProgress", now),
			average: value(line, "QueueLengthAverage", now), maximum: value(line, "QueueLengthMaximum", now), wait_s: value(line, "AverageQueueTime", now),
			utilization: STATIONS.has(def.id) ? value(e, "Utilisation", now) : null, states,
		};
	});
}

export const typeLabel = (m: Model, id: string): string => t(m.ops.visibleObjects().map(e => m.ops.defOf(e)!).find(d => d.id === id)?.label ?? id);

/** 出荷の合計（1 時間あたり） */
export function perHour(m: Model, s: Span): number {
	return results(m).filter(r => r.type === "sink").reduce((a, r) => a + (r.in ?? 0), 0) / s.hours;
}

export interface Finding { kind: "bottleneck" | "growing" | "blocked" | "starved" | "idle"; parts: string[]; text: string; advice?: string }

/** 流している間の動き。hours の時刻ごとに、出口に着いた合計と、列ごとの長さ */
export interface Trace { hours: number[]; arrived: number[]; lines: { name: string; length: number[] }[] }

/** 詰まりの原因を調べる。流しながら待ちの長さを測り、伸び続ける列と、その先の部品の余力から判断する */
export function why(m: Model, s: Span, tell?: (done: number) => void): { rows: Row[]; findings: Finding[]; perHour: number; trace: Trace } {
	const MARKS = 60, ops = m.ops, all = ops.visibleObjects();
	const lines = all.flatMap(e => { const q = output(e, "QueueLength", 0) !== undefined || ops.defOf(e)!.id === "queue" ? e : ops.innerQueue(e); return q === null ? [] : [{ owner: e, q }]; });
	const seen = new Map<Entity, number[]>(lines.map(l => [l.q, []])), sinks = all.filter(e => ops.defOf(e)!.id === "sink"), hours: number[] = [], arrived: number[] = [];
	run(m, s, Array.from({ length: MARKS }, (_, i) => (i + 1) / MARKS), h => {
		const now = m.engine.simTime();
		hours.push(h);
		arrived.push(sinks.reduce((x, e) => x + (value(e, "NumberAdded", now) ?? 0), 0));
		for (const { q } of lines) seen.get(q)!.push(value(q, "QueueLength", now) ?? 0);
	}, tell);
	const rows = results(m), row = new Map(rows.map(r => [r.name, r])), links = ops.links(), findings: Finding[] = [];
	const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length), third = MARKS / 3;
	const now = m.engine.simTime();
	const takers = (e: Entity): DisplayEntity[] => (row.get(e.getName())?.utilization !== null && ops.defOf(e)!.id !== "queue" ? [e as DisplayEntity] : links.filter(([a]) => a === e).map(([, b]) => b as DisplayEntity));
	const named = new Set<string>(), quoted = (names: string[]) => names.map(n => t("“{0}”", n)).join(t(", ")), pct = (v: number) => (v * 100).toFixed(0);
	const ahead = t("Look at what comes after it, not at this object");
	for (const { owner, q } of lines) {
		const l = seen.get(q)!, a = mean(l.slice(0, third)), b = mean(l.slice(third, 2 * third)), c = mean(l.slice(2 * third));
		const added = value(q, "NumberAdded", now) ?? 0;
		// 三つの区間で伸び続け、しかも増え方が来た数の 1% を超える
		if (!(c > b && b > a && c - a > 3 && (c - a) > added * 0.01)) continue;
		const to = takers(owner), names = to.map(e => e.getName());
		const grow = (l[l.length - 1] - l[0]) / (s.hours * (MARKS - 1) / MARKS);
		findings.push({ kind: "growing", parts: [owner.getName()], text: t("The line at {0} keeps growing (about {1} more per hour, {2} at the end)", quoted([owner.getName()]), grow.toFixed(1), l[l.length - 1]) });
		const busy = to.map(e => row.get(e.getName())!).filter(r => r.utilization !== null), made = busy.reduce((x, r) => x + (r.out ?? 0), 0), used = busy.reduce((x, r) => x + r.utilization!, 0);
		if (busy.length === 0) continue;
		const blocked = busy.reduce((x, r) => x + (r.states.Blocked ?? 0), 0) / busy.length;
		for (const n of names) named.add(n);
		if (used / busy.length > 0.85 && made > 0) {
			const can = made / used * busy.length / s.hours, want = added / s.hours, need = Math.ceil(want / (can / busy.length) / 0.9);
			const f: Finding = { kind: "bottleneck", parts: names, text: t("{0}: not enough capacity. {1} per hour arrive, but at most {2} can be handled", quoted(names), want.toFixed(1), can.toFixed(1)) };
			f.advice = t("Go from {0} to {1} units, or cut the process time to {2}% of today’s or less (either should bring utilization down to about 90%)", busy.length, Math.max(need, busy.length + 1), Math.floor(can / want * 0.9 * 100));
			findings.push(f);
		} else if (blocked > 0.05) findings.push({ kind: "blocked", parts: names, text: t("{0}: stopped {1}% of the time because the way ahead is full", quoted(names), pct(blocked)), advice: ahead });
	}
	const station = rows.filter(r => r.utilization !== null && r.type !== "resource");
	if (!findings.some(f => f.kind === "bottleneck")) {
		const top = [...station].sort((a, b) => b.utilization! - a.utilization!)[0];
		if (top !== undefined && top.utilization! > 0) findings.push({ kind: "bottleneck", parts: [top.name], text: t("No line keeps growing. The busiest is {0} (utilization {1}%). If the volume goes up, this is where it jams first", quoted([top.name]), pct(top.utilization!)) });
	}
	for (const r of station) {
		if (!named.has(r.name) && (r.states.Blocked ?? 0) > 0.05) findings.push({ kind: "blocked", parts: [r.name], text: t("{0}: stopped {1}% of the time because the way ahead is full", quoted([r.name]), pct(r.states.Blocked)), advice: ahead });
		if ((r.in ?? 0) === 0) findings.push({ kind: "starved", parts: [r.name], text: t("Nothing ever reached {0}", quoted([r.name])), advice: t("Check how it is connected") });
		else if (r.utilization! < 0.3) findings.push({ kind: "idle", parts: [r.name], text: t("{0} has time to spare (utilization {1}%)", quoted([r.name]), pct(r.utilization!)) });
	}
	return { rows, findings, perHour: perHour(m, s), trace: { hours, arrived, lines: lines.map(l => ({ name: l.owner.getName(), length: seen.get(l.q)! })) } };
}
