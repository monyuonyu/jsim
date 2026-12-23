/* 画面と同じ計算（app/src/report/flow.ts）を、端末から使うための物 */
import type { DisplayEntity } from "../src/jaamsim/internal.ts";
import { t } from "../app/src/i18n.ts";
import * as flow from "../app/src/report/flow.ts";
import { flowOrder, output, value, type Row, type Span } from "../app/src/report/flow.ts";
import { part, type Model } from "./model.ts";
import { num, UsageError } from "./text.ts";

export { flowOrder, perHour, results, RunError, type Row, type Span } from "../app/src/report/flow.ts";

/** 流す長さを決める。決めていない時は、そう断る（note） */
export function span(m: Model, hours: number | null, warmup: number | null): Span & { note: string | null } {
	if (hours !== null && !(hours > 0)) throw new UsageError("流す長さは 0 より大きくする");
	const s = flow.span(m, hours, warmup);
	return { ...s, note: s.chosen ? null : `長さの指定が無いので ${s.hours} 時間流した（--hours で変えられる）` };
}

/** 進みを標準エラーに出す。すぐ終わる時は何も出さない */
function meter(): (done: number) => void {
	if (process.stderr.isTTY !== true) return () => {};
	const t0 = performance.now();
	let shown = 0;
	return done => {
		if (done >= 1) { if (shown > 0) process.stderr.write("\r\x1b[K"); return; }
		if (performance.now() - Math.max(shown, t0 + 700) <= 200) return;
		shown = performance.now();
		process.stderr.write(`\r流している… ${Math.round(done * 100)}%  `);
	};
}
export const run = (m: Model, s: Span, marks: number[] = [], look: (hours: number) => void = () => {}): void => flow.run(m, s, marks, look, meter());
export const why = (m: Model, s: Span): ReturnType<typeof flow.why> => flow.why(m, s, meter());

/** 部品の状態の名前。状態の無い部品は「-」 */
export const stateName = (s: string): string => (s === "None" ? "-" : t(s));

export const HEAD = ["部品", "種類", "入った数", "出た数", "今の中身", "待ち 平均", "待ち 最大", "待ち時間(秒)", "稼働率(%)"];
export const cells = (r: Row, label: string): string[] => [r.name, label, num(r.in, 0), num(r.out, 0), num(r.content, 0), num(r.average, 2), num(r.maximum, 0), num(r.wait_s, 1), num(r.utilization === null ? null : r.utilization * 100, 1)];

/** 時間ごとの、待ちの長さと部品の状態 */
export function timeline(m: Model, s: Span, everyHours: number, only: string[]): { head: string[]; rows: (string | number)[][] } {
	const parts = (only.length > 0 ? only.map(n => part(m, n)) : flowOrder(m)).filter(e => only.length > 0 || ["queue", "processor", "conveyor", "sink", "resource", "entproc"].includes(m.ops.defOf(e as DisplayEntity)?.id ?? ""));
	const n = Math.floor(s.hours / everyHours + 1e-9), rows: (string | number)[][] = [];
	if (n < 1 || n > 100000) throw new UsageError("--every は、流す長さより短くする（10 万行まで）");
	run(m, s, Array.from({ length: n }, (_, i) => (i + 1) * everyHours / s.hours), h => {
		const now = m.engine.simTime();
		rows.push([h.toFixed(3), ...parts.map(e => {
			const id = m.ops.defOf(e as DisplayEntity)?.id, q = id === "processor" ? m.ops.innerQueue(e) : null;
			if (id === "processor" || id === "entproc") return `${stateName(String(output(e, "State", now)))}${q !== null && m.engine.getInputString(e, "WaitQueue") === q.getName() ? ` 待ち${value(q, "QueueLength", now) ?? 0}` : ""}`;
			if (id === "sink") return value(e, "NumberAdded", now) ?? "";
			return value(e, "QueueLength", now) ?? value(e, "UnitsInUse", now) ?? value(e, "NumberInProgress", now) ?? value(e, "NumberAdded", now) ?? "";
		})]);
	});
	return { head: ["時間", ...parts.map(e => e.getName() + (m.ops.defOf(e as DisplayEntity)?.id === "sink" ? "（着いた数）" : ""))], rows };
}
