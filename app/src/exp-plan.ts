/* 実験で変えられる設定と、測る物の一覧。画面の「実験」と、コマンドの jsim exp が使う */
import type { Entity } from "../../src/jaamsim/internal.ts";
import { SampleStatistics } from "../../src/jaamsim/Statistics/SampleStatistics.ts";
import type { Metric } from "./exp-core.ts";
import { t } from "./i18n.ts";
import { DISTS, type ModelOps } from "./model.ts";

/** 変えられる設定（unit は値の後ろに付ける単位） */
export interface Param { id: string; label: string; ent: string; key: string; unit: string; now: string }
export interface Column extends Metric { label: string; digits: number; percent?: boolean }

export function paramsOf(ops: ModelOps): Param[] {
	const list: Param[] = [];
	for (const e of ops.visibleObjects()) {
		const def = ops.defOf(e)!;
		for (const p of def.props) {
			const label = `${e.getName()}: ${t(p.label)}`;
			if (p.kind === "time") {
				const s = ops.getTime(e, p.key);
				if (s.raw !== undefined) continue;  // 式や別の部品の値は、数として変えられない
				if (s.kind === "const") list.push({ id: `${e.getName()}.${p.key}`, label, ent: e.getName(), key: p.key, unit: s.unit, now: String(s.params[0]) });
				else DISTS[s.kind].params.forEach((q, i) => list.push({
					id: `${e.getName()}.${p.key}.${q.key}`, label: `${label} (${t(q.label)})`, ent: ops.helperName(e, p.key), key: q.key, unit: q.time ? s.unit : "", now: String(s.params[i]) }));
			}
			else if (p.kind === "int" || p.kind === "number")
				list.push({ id: `${e.getName()}.${p.key}`, label, ent: e.getName(), key: p.key, unit: "", now: ops.engine.getInputString(e, p.key) });
		}
	}
	return list;
}

/** この部品の並びで測る物 */
export function columnsOf(ops: ModelOps): Column[] {
	const c: Column[] = [];
	const each = (id: string, f: (e: Entity, n: string) => void) => { for (const e of ops.visibleObjects()) if (ops.defOf(e)?.id === id) f(e, e.getName()); };
	each("sink", (_e, ent) => c.push({ ent, output: "NumberAdded", perHour: true, label: t("{0}: items per hour", ent), digits: 1 }));
	each("queue", (_e, ent) => c.push(
		{ ent, output: "QueueLengthAverage", label: t("{0}: average content", ent), digits: 2 },
		{ ent, output: "QueueLengthMaximum", label: t("{0}: maximum content", ent), digits: 1 },
		{ ent, output: "AverageQueueTime", label: t("{0}: average staytime (s)", ent), digits: 1 }));
	for (const id of ["processor", "entproc", "resource"])
		each(id, (_e, ent) => c.push({ ent, output: "Utilisation", label: t("{0}: utilization (%)", ent), digits: 1, percent: true }));
	return c;
}

/** 平均と、その 95% 信頼区間の幅の半分 */
export function summary(vals: number[]): { mean: number; ci: number } {
	const st = new SampleStatistics();
	for (const v of vals) st.addValue(v);
	return { mean: vals.length > 0 ? st.getMean() : NaN, ci: st.getConfidenceInterval95() };
}
