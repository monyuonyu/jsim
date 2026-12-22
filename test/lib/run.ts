// 試験からモデルを組んで走らせるための小さな道具
import { crc32 } from "node:zlib";
import { JaamSimModel } from "../../src/jaamsim/internal.ts";
import type { EventTraceListener } from "../../src/jaamsim/events/EventManager.ts";

export type Def = [type: string, name: string, inputs?: Record<string, string>];

export function build(defs: Def[], sim: Record<string, string> = {}): JaamSimModel {
	const sm = new JaamSimModel("試験");
	sm.autoLoad();
	sm.setBatchRun(true);
	for (const [k, v] of Object.entries(sim)) sm.setInput("Simulation", k, v);
	for (const [type, name] of defs) sm.defineEntity(type, name);
	for (const [, name, inputs] of defs)
		for (const [k, v] of Object.entries(inputs ?? {})) sm.setInput(name, k, v);
	return sm;
}

/** 最後まで走らせる。戻り値は、実行した事象の数と、順番の照合値 */
export function run(sm: JaamSimModel, traced = false): { events: number; crc: number } {
	let events = 0, crc = 0, error: unknown = null;
	const trc = {
		traceEvent(k: number, p: number, t: { getDescription(): string }) { events++; crc = crc32(`${k} ${p} ${t.getDescription()}\n`, crc); },
		traceWait() {}, traceSchedProcess() {}, traceProcessStart() {}, traceProcessEnd() {}, traceInterrupt() {}, traceKill() {},
		traceWaitUntil() {}, traceSchedUntil() {}, traceConditionalEval() {}, traceConditionalEvalEnded() {},
	} as EventTraceListener;
	sm.start({ runEnded() {}, handleRuntimeError(_m, t) { error = t; } }, traced ? trc : null);
	if (error !== null) throw error;
	return { events, crc };
}

export function near(actual: number, expected: number, rel: number, what: string): void {
	if (!(Math.abs(actual - expected) <= rel * Math.abs(expected)))
		throw new Error(`${what}: ${actual}（理論 ${expected}、許す差 ${rel * 100}%）`);
}
