/*
 * TypeScript 版の側（tools/verify/RefTrace.java と同じ条件・同じ形）。
 * 使い方: node --import tsx tools/verify/ts-trace.ts モデル.cfg [記録を全部書き出すファイル]   環境変数 CAP: 時間の上限（h、既定 100）
 */
import { resolve } from "node:path";
import { crc32 } from "node:zlib";
import { closeSync, openSync, writeSync } from "node:fs";
import { JaamSimModel, Entity, InputAgent, jstr } from "../../src/jaamsim/internal.ts";
import type { RunListener } from "../../src/jaamsim/basicsim/RunListener.ts";
import type { EventTraceListener } from "../../src/jaamsim/events/EventManager.ts";
import type { ProcessTarget } from "../../src/jaamsim/events/ProcessTarget.ts";

const file = resolve(process.argv[2]);
const full = process.argv[3] ? openSync(process.argv[3], "w") : null;
let buf: string[] = [], n = 0, events = 0, crc = 0;
const marks: string[] = [];
const flush = () => {
	const s = buf.length > 0 ? buf.join("\n") + "\n" : "";
	crc = crc32(s, crc);
	if (full !== null) writeSync(full, s);
	buf = [];
	marks.push(`#trace ${n}\t${crc.toString(16)}`);
};
let ended = false;  // 終わった後の記録は数えない（Java 版の側と同じ）
const put = (s: string) => { if (ended) return; buf.push(s); if (++n % 10000 === 0) flush(); };
/** 「来ない」の印は、Java では Long の最大値、TS では安全に数えられる最大の整数。同じ意味なので Java の書き方にそろえる */
const tk = (k: number) => k === Number.MAX_SAFE_INTEGER ? "9223372036854775807" : k;
const d = (t: ProcessTarget) => t.getDescription() ?? "";
const trc: EventTraceListener = {
	traceEvent(k, p, t) { events++; put(`E ${tk(k)} ${p} ${d(t)}`); },
	traceWait(k, p) { put(`W ${tk(k)} ${p}`); },
	traceSchedProcess(k, p, t) { put(`S ${tk(k)} ${p} ${d(t)}`); },
	traceProcessStart(t) { put(`P ${d(t)}`); },
	traceProcessEnd() { put("X"); },
	traceInterrupt(k, p, t) { put(`I ${tk(k)} ${p} ${d(t)}`); },
	traceKill(k, p, t) { put(`K ${tk(k)} ${p} ${d(t)}`); },
	traceWaitUntil() { put("U"); },
	traceSchedUntil(t) { put(`V ${d(t)}`); },
	traceConditionalEval(t) { put(`C ${d(t)}`); },
	traceConditionalEvalEnded(w, t) { put(`D ${w} ${d(t)}`); },
};
const out: string[] = [];
const sm = new JaamSimModel(file.slice(file.lastIndexOf("/") + 1));
sm.autoLoad();
sm.setBatchRun(true);
sm.configure(file);
sm.postLoad();
if (sm.getNumErrors() > 0) { console.log("入力のエラー\t" + sm.getNumErrors()); process.exit(2); }
const cap = Number(process.env.CAP ?? 100);
if (sm.getSimulation()!.getRunDuration() > cap * 3600)
	sm.setInput("Simulation", "RunDuration", `${jstr(cap)} h`);
sm.setInput("Simulation", "NumberOfReplications", "1");
sm.setInput("Simulation", "PauseTime", "");
const listener: RunListener = {
	runEnded() { ended = true; },
	handleRuntimeError(_m, t) { out.push("実行の誤り\t" + String(t)); },
};
const t0 = performance.now();
sm.start(listener, process.env.NOTRACE ? null : trc);
const sec = (performance.now() - t0) / 1000;
flush();
if (full !== null) closeSync(full);
out.push(...marks, `#events\t${events}`, `#seconds\t${sec}`);
const t = sm.getSimTime();
out.push("simTime\t" + jstr(t));
let num = 0;
for (const ent of sm.getClonesOfIterator(Entity)) {
	num++;
	if (num > 5000 && num % 50 !== 0) continue;  // 5000 個より先は 50 個に 1 個だけ（RefTrace.java と同じ）
	for (const o of ent.getAllOutputs()) {
		// 参照とつながりの一覧は先頭の 500 個だけ（RefTrace.java と同じ）
		if (num > 500 && ["EntityReferenceList", "EntityDependentList", "NextList", "PreviousList"].includes(o.getName())) continue;
		let s: string;
		try { s = InputAgent.getValueAsString(sm, o, t, "%s", 1.0, ""); }
		catch (e) { s = "誤り " + ((e as Error)?.constructor?.name ?? "?"); }
		out.push(ent.getName() + "." + o.getName() + "\t" + s.replace(/\n/g, " "));
	}
}
// 標準出力（管）への大きな書き込みは途中で切れることがあるので、書き切るまで待つ
await new Promise<void>(ok => process.stdout.write(out.join("\n") + "\n", () => ok()));
