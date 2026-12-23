/* 流す・結果をまとめる・詰まりの原因を調べる */
import type { DisplayEntity, Entity } from "../src/jaamsim/internal.ts";
import { getOutputDef } from "../src/jaamsim/input/OutputRegistry.ts";
import { t } from "../app/src/i18n.ts";
import { part, type Model } from "./model.ts";
import { num, UsageError } from "./text.ts";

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

export interface Span { hours: number; warmup: number; note: string | null }

/** 流す長さを決める。指定 → モデルの設定 → 8 時間 */
export function span(m: Model, hours: number | null, warmup: number | null): Span {
	const sim = m.engine.sm.getSimulation()!, own = sim.getRunDuration() / 3600, set = own < YEAR * 0.999;
	const s = { hours: hours ?? (set ? own : DEFAULT_HOURS), warmup: warmup ?? sim.getInitializationTime() / 3600, note: null as string | null };
	if (!(s.hours > 0)) throw new UsageError("流す長さは 0 より大きくする");
	if (hours === null && !set) s.note = `長さの指定が無いので ${DEFAULT_HOURS} 時間流した（--hours で変えられる）`;
	m.engine.setInput(sim, "RunDuration", `${s.hours} h`);
	m.engine.setInput(sim, "InitializationDuration", `${s.warmup} h`);
	return s;
}

/** 最後まで流す。marks（測り始めからの時間の割合 0〜1）の所で look を呼ぶ。長い時は進みを標準エラーに出す */
export function run(m: Model, s: Span, marks: number[] = [], look: (hours: number) => void = () => {}): void {
	const { engine } = m, all = (s.hours + s.warmup) * 3600, stops = marks.map(k => (s.warmup + s.hours * k) * 3600), t0 = performance.now();
	let step = all / 200, shown = 0;
	const tty = process.stderr.isTTY === true;
	for (let now = 0, i = 0; engine.state !== "ended" && now < all;) {
		const next = Math.min(all, stops[i] ?? all, now + step), from = performance.now();
		const err = engine.advanceTo(next);
		if (err !== null) throw new RunError(err);
		const ms = performance.now() - from;
		step *= ms < 40 ? 2 : ms > 400 ? 0.5 : 1;
		now = next;
		while (i < stops.length && stops[i] <= now) { look(now / 3600 - s.warmup); i++; }
		if (tty && performance.now() - Math.max(shown, t0 + 700) > 200) {
			shown = performance.now();
			process.stderr.write(`\r流している… ${Math.round(now / all * 100)}%  `);
		}
	}
	if (tty && shown > 0) process.stderr.write("\r\x1b[K");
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

export const HEAD = ["部品", "種類", "入った数", "出た数", "今の中身", "待ち 平均", "待ち 最大", "待ち時間(秒)", "稼働率(%)"];
export const cells = (r: Row, label: string): string[] => [r.name, label, num(r.in, 0), num(r.out, 0), num(r.content, 0), num(r.average, 2), num(r.maximum, 0), num(r.wait_s, 1), num(r.utilization === null ? null : r.utilization * 100, 1)];
export const typeLabel = (m: Model, id: string): string => t(m.ops.visibleObjects().map(e => m.ops.defOf(e)!).find(d => d.id === id)?.label ?? id);

/** 出荷の合計（1 時間あたり） */
export function perHour(m: Model, s: Span): number {
	return results(m).filter(r => r.type === "sink").reduce((a, r) => a + (r.in ?? 0), 0) / s.hours;
}

export interface Finding { kind: "bottleneck" | "growing" | "blocked" | "starved" | "idle"; parts: string[]; text: string; advice?: string }

/** 流している間の動き。hours の時刻ごとに、出口に着いた合計と、列ごとの長さ */
export interface Trace { hours: number[]; arrived: number[]; lines: { name: string; length: number[] }[] }

/** 詰まりの原因を調べる。流しながら待ちの長さを測り、伸び続ける列と、その先の部品の余力から判断する */
export function why(m: Model, s: Span): { rows: Row[]; findings: Finding[]; perHour: number; trace: Trace } {
	const MARKS = 60, ops = m.ops, all = ops.visibleObjects();
	const lines = all.flatMap(e => { const q = output(e, "QueueLength", 0) !== undefined || ops.defOf(e)!.id === "queue" ? e : ops.innerQueue(e); return q === null ? [] : [{ owner: e, q }]; });
	const seen = new Map<Entity, number[]>(lines.map(l => [l.q, []])), sinks = all.filter(e => ops.defOf(e)!.id === "sink"), hours: number[] = [], arrived: number[] = [];
	run(m, s, Array.from({ length: MARKS }, (_, i) => (i + 1) / MARKS), h => {
		const now = m.engine.simTime();
		hours.push(h);
		arrived.push(sinks.reduce((x, e) => x + (value(e, "NumberAdded", now) ?? 0), 0));
		for (const { q } of lines) seen.get(q)!.push(value(q, "QueueLength", now) ?? 0);
	});
	const rows = results(m), row = new Map(rows.map(r => [r.name, r])), links = ops.links(), findings: Finding[] = [];
	const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length), third = MARKS / 3;
	const now = m.engine.simTime();
	const takers = (e: Entity): DisplayEntity[] => (row.get(e.getName())?.utilization !== null && ops.defOf(e)!.id !== "queue" ? [e as DisplayEntity] : links.filter(([a]) => a === e).map(([, b]) => b as DisplayEntity));
	const named = new Set<string>();
	for (const { owner, q } of lines) {
		const l = seen.get(q)!, a = mean(l.slice(0, third)), b = mean(l.slice(third, 2 * third)), c = mean(l.slice(2 * third));
		const added = value(q, "NumberAdded", now) ?? 0;
		// 三つの区間で伸び続け、しかも増え方が来た数の 1% を超える
		if (!(c > b && b > a && c - a > 3 && (c - a) > added * 0.01)) continue;
		const to = takers(owner), names = to.map(e => e.getName());
		const grow = (l[l.length - 1] - l[0]) / (s.hours * (MARKS - 1) / MARKS);
		findings.push({ kind: "growing", parts: [owner.getName()], text: `「${owner.getName()}」の待ちが伸び続けている（1 時間に約 ${grow.toFixed(1)} 個ずつ。終わりに ${l[l.length - 1]} 個）` });
		const busy = to.map(e => row.get(e.getName())!).filter(r => r.utilization !== null), made = busy.reduce((x, r) => x + (r.out ?? 0), 0), used = busy.reduce((x, r) => x + r.utilization!, 0);
		if (busy.length === 0) continue;
		const blocked = busy.reduce((x, r) => x + (r.states.Blocked ?? 0), 0) / busy.length;
		for (const n of names) named.add(n);
		if (used / busy.length > 0.85 && made > 0) {
			const can = made / used * busy.length / s.hours, want = added / s.hours, need = Math.ceil(want / (can / busy.length) / 0.9);
			const f: Finding = { kind: "bottleneck", parts: names, text: `${names.map(n => `「${n}」`).join("")}が足りない。来るのは 1 時間に ${want.toFixed(1)} 個、こなせるのは最大 ${can.toFixed(1)} 個` };
			f.advice = `${busy.length} 台 → ${Math.max(need, busy.length + 1)} 台に増やすか、処理の時間を今の ${Math.floor(can / want * 0.9 * 100)}% 以下に縮める（稼働率 90% に収まる見込み）`;
			findings.push(f);
		} else if (blocked > 0.05) findings.push({ kind: "blocked", parts: names, text: `${names.map(n => `「${n}」`).join("")}は、先が詰まって止まっている時間が ${(blocked * 100).toFixed(0)}%`, advice: "この部品ではなく、その先を見る" });
	}
	const station = rows.filter(r => r.utilization !== null && r.type !== "resource");
	if (!findings.some(f => f.kind === "bottleneck")) {
		const top = [...station].sort((a, b) => b.utilization! - a.utilization!)[0];
		if (top !== undefined && top.utilization! > 0) findings.push({ kind: "bottleneck", parts: [top.name], text: `待ちが伸び続けている所は無い。一番忙しいのは「${top.name}」（稼働率 ${(top.utilization! * 100).toFixed(0)}%）。量が増えると、ここが先に詰まる` });
	}
	for (const r of station) {
		if (!named.has(r.name) && (r.states.Blocked ?? 0) > 0.05) findings.push({ kind: "blocked", parts: [r.name], text: `「${r.name}」は、先が詰まって止まっている時間が ${(r.states.Blocked * 100).toFixed(0)}%`, advice: "この部品ではなく、その先を見る" });
		if ((r.in ?? 0) === 0) findings.push({ kind: "starved", parts: [r.name], text: `「${r.name}」には品物が 1 つも来なかった`, advice: "つなぎ方を確かめる（jsim check）" });
		else if (r.utilization! < 0.3) findings.push({ kind: "idle", parts: [r.name], text: `「${r.name}」は手が空いている（稼働率 ${(r.utilization! * 100).toFixed(0)}%）` });
	}
	return { rows, findings, perHour: perHour(m, s), trace: { hours, arrived, lines: lines.map(l => ({ name: l.owner.getName(), length: seen.get(l.q)! })) } };
}

/** 時間ごとの、待ちの長さと部品の状態 */
export function timeline(m: Model, s: Span, everyHours: number, only: string[]): { head: string[]; rows: (string | number)[][] } {
	const parts = (only.length > 0 ? only.map(n => part(m, n)) : flowOrder(m)).filter(e => only.length > 0 || ["queue", "processor", "conveyor", "sink", "resource", "entproc"].includes(m.ops.defOf(e as DisplayEntity)?.id ?? ""));
	const n = Math.floor(s.hours / everyHours + 1e-9), rows: (string | number)[][] = [];
	if (n < 1 || n > 100000) throw new UsageError("--every は、流す長さより短くする（10 万行まで）");
	run(m, s, Array.from({ length: n }, (_, i) => (i + 1) * everyHours / s.hours), h => {
		const now = m.engine.simTime();
		rows.push([h.toFixed(3), ...parts.map(e => {
			const id = m.ops.defOf(e as DisplayEntity)?.id, q = id === "processor" ? m.ops.innerQueue(e) : null;
			if (id === "processor" || id === "entproc") return `${STATES[String(output(e, "State", now))] ?? String(output(e, "State", now))}${q !== null && m.engine.getInputString(e, "WaitQueue") === q.getName() ? ` 待ち${value(q, "QueueLength", now) ?? 0}` : ""}`;
			if (id === "sink") return value(e, "NumberAdded", now) ?? "";
			return value(e, "QueueLength", now) ?? value(e, "UnitsInUse", now) ?? value(e, "NumberInProgress", now) ?? value(e, "NumberAdded", now) ?? "";
		})]);
	});
	return { head: ["時間", ...parts.map(e => e.getName() + (m.ops.defOf(e as DisplayEntity)?.id === "sink" ? "（着いた数）" : ""))], rows };
}
export const STATES: Record<string, string> = { Working: "作業中", Idle: "空き", Blocked: "先が詰まり", Stopped: "停止", Setup: "段取り", Maintenance: "点検", Breakdown: "故障", None: "-" };
