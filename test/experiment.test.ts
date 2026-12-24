// 実験: 1 回ごとの結果は「案と反復の番号」だけで決まる（並列に流しても、1 回ずつ流しても同じになるための条件）
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExpRunner, ideasOf, type ExpSpec, type Job, type Param } from "../app/src/exp-core.ts";
import { near } from "./lib/run.ts";

const file = join(mkdtempSync(join(tmpdir(), "jsim-")), "m.cfg");
writeFileSync(file, `
Define SimEntity { Proto }
Define ExponentialDistribution { Arr Svc }
Define EntityGenerator { Gen }
Define Queue { Q }
Define Server { S }
Define EntitySink { Out }
Arr UnitType { TimeUnit } RandomSeed { 1 } Mean { 10 s }
Svc UnitType { TimeUnit } RandomSeed { 2 } Mean { 7 s }
Gen PrototypeEntity { Proto } InterArrivalTime { Arr } NextComponent { S }
S WaitQueue { Q } ServiceTime { Svc } NextComponent { Out }
`);
const spec = (hours: number): ExpSpec => ({
	cfg: "", hours, warmup: 1,
	metrics: [{ ent: "Out", output: "NumberAdded", perHour: true }, { ent: "Q", output: "QueueLengthAverage" }, { ent: "S", output: "Utilisation" }],
	scenarios: [[], [{ ent: "Svc", key: "Mean", value: "5 s" }]],
});
const runner = (h: number) => new ExpRunner(spec(h), sm => sm.configure(file));

test("流す順番と、使う Worker が違っても、結果は 1 ビットも変わらない", () => {
	const jobs: Job[] = [0, 1].flatMap(scenario => [1, 2, 3, 4].map(rep => ({ scenario, rep })));
	const one = runner(20), strip = (r: { values: number[]; error: string | null }) => { assert.equal(r.error, null); return r.values; };
	const seq = jobs.map(j => strip(one.run(j)));
	const a = runner(20), b = runner(20), mixed: number[][] = [];
	[5, 2, 7, 0, 3, 6, 1, 4].forEach((k, i) => { mixed[k] = strip((i % 2 ? a : b).run(jobs[k])); });
	assert.deepEqual(mixed, seq);
	assert.equal(new Set(seq.map(v => v.join())).size, seq.length);  // 反復ごとに乱数が違う
});

test("ならし運転の後だけを測り、1 時間あたりに直す", () => {
	const r = runner(2000);
	const [out, , use] = r.run({ scenario: 0, rep: 1 }).values;
	near(out, 360, 0.02, "1 時間あたりの数");
	near(use, 0.7, 0.02, "稼働率");
	near(r.run({ scenario: 1, rep: 1 }).values[2], 0.5, 0.02, "作業を 5 秒にした時の稼働率");
});

test("無い部品を変えようとしたら、その回だけ誤りになる", () => {
	const s = spec(1);
	s.scenarios.push([{ ent: "Nothing", key: "Mean", value: "1 s" }]);
	const r = new ExpRunner(s, sm => sm.configure(file));
	assert.match(r.run({ scenario: 2, rep: 1 }).error!, /Nothing/);
	assert.equal(r.run({ scenario: 0, rep: 1 }).error, null);
});

test("すぐ試せる比べ方: 時間は2割の増減、個数は1つずつ増やす。使えない値は出さず、部品が偏らない", () => {
	const p = (id: string, unit: string, now: string): Param => ({ id, label: id, ent: id.split(".")[0], key: id.split(".")[1], unit, now });
	const got = ideasOf([p("P1.time", "s", "10"), p("P1.capacity", "", "1"), p("Q1.max", "", ""), p("P2.setup", "s", "0"), p("P2.speed", "", "1.5"), p("P3.time", "min", "0.35")]);
	assert.deepEqual(got.map(i => [i.param.id, i.values]), [["P1.time", [8, 10, 12]], ["P3.time", [0.28, 0.35, 0.42]], ["P1.capacity", [1, 2, 3]]]);
	assert.equal(ideasOf([1, 2, 3, 4, 5, 6].map(i => p(`S${i}.time`, "s", "5"))).length, 4);
});
