// 本家に頼らない答え合わせ: 待ち行列の理論（式で答えが分かっている問題）と、いつでも成り立つはずの法則
import { test } from "node:test";
import assert from "node:assert/strict";
import { build, run, near, type Def } from "./lib/run.ts";

const EXP = (name: string, mean: string, seed: number): Def =>
	["ExponentialDistribution", name, { UnitType: "TimeUnit", RandomSeed: String(seed), Mean: mean }];
const HOURS = 300;  // 到着 0.8/s なら約 86 万人
const SIM = { RunDuration: `${HOURS} h`, InitializationDuration: "1 h" };

/** 1 本の列に 1 台の窓口。到着は毎秒 lambda 人 */
function station(lambda: number, service: string, extra: Def[]) {
	const sm = build([
		["SimEntity", "Proto"], EXP("Arr", `${1 / lambda} s`, 1), ...extra, ["Queue", "Q"], ["EntitySink", "Sink"],
		["Server", "S1", { WaitQueue: "Q", ServiceTime: service, NextComponent: "Sink" }],
		["EntityGenerator", "Gen", { PrototypeEntity: "Proto", InterArrivalTime: "Arr", NextComponent: "S1" }],
	], SIM);
	run(sm);
	return { Lq: sm.getDoubleValue("[Q].QueueLengthAverage"), Wq: sm.getDoubleValue("[Q].AverageQueueTime / 1[s]") };
}

test("M/M/1: 平均の列の長さと待ち時間が理論どおり", () => {
	const { Lq, Wq } = station(0.8, "Svc", [EXP("Svc", "1 s", 2)]);
	near(Lq, 3.2, 0.04, "列の長さ");       // ρ²/(1-ρ)
	near(Wq, 4.0, 0.04, "待ち時間");       // ρ/(μ-λ)
	near(Lq, 0.8 * Wq, 0.005, "リトルの法則 L=λW");
});

test("M/D/1: 作業時間が一定なら、待ちは M/M/1 の半分", () => {
	near(station(0.8, "1 s", []).Lq, 1.6, 0.03, "列の長さ");
});

test("M/G/1（アーラン分布）: ポラチェック・ヒンチンの式どおり", () => {
	const e: Def = ["ErlangDistribution", "Svc", { UnitType: "TimeUnit", RandomSeed: "2", Mean: "1 s", Shape: "2" }];
	near(station(0.8, "Svc", [e]).Lq, 2.4, 0.04, "列の長さ");  // ρ²(1+Cs²)/(2(1-ρ))、Cs²=1/2
});

test("2 工程の直列（ジャクソンのネットワーク）: 後ろの工程も M/M/1 と同じになる", () => {
	const sm = build([
		["SimEntity", "Proto"], EXP("Arr", "1.25 s", 1), EXP("Svc1", "1 s", 2), EXP("Svc2", "0.9 s", 3),
		["Queue", "Q1"], ["Queue", "Q2"], ["EntitySink", "Sink"], ["Server", "S1"], ["Server", "S2"],
		["EntityGenerator", "Gen", { PrototypeEntity: "Proto", InterArrivalTime: "Arr", NextComponent: "S1" }],
	], SIM);
	for (const [k, v] of [["WaitQueue", "Q1"], ["ServiceTime", "Svc1"], ["NextComponent", "S2"]]) sm.setInput("S1", k, v);
	for (const [k, v] of [["WaitQueue", "Q2"], ["ServiceTime", "Svc2"], ["NextComponent", "Sink"]]) sm.setInput("S2", k, v);
	run(sm);
	near(sm.getDoubleValue("[Q1].QueueLengthAverage"), 3.2, 0.04, "前の工程");
	near(sm.getDoubleValue("[Q2].QueueLengthAverage"), 0.72 ** 2 / (1 - 0.72), 0.04, "後ろの工程");
});

test("M/M/3: 1 本の列を 3 台で受ける（アーラン C の式どおり）", () => {
	const lambda = 2.4, a = 2.4, c = 3, rho = a / c;
	const top = (a ** c / 6) / (1 - rho), pw = top / (1 + a + a * a / 2 + top);
	const sm = build([
		["SimEntity", "Proto"], EXP("Arr", `${1 / lambda} s`, 1), EXP("Svc", "1 s", 2),
		["Resource", "Pool", { Capacity: "3" }], ["Queue", "Q"], ["EntitySink", "Sink"],
		["Release", "Rel", { ResourceList: "Pool", NumberOfUnits: "1", NextComponent: "Sink" }],
		["EntityDelay", "Work", { Duration: "Svc", NextComponent: "Rel" }],
		["Seize", "Sz", { ResourceList: "Pool", NumberOfUnits: "1", WaitQueue: "Q", NextComponent: "Work" }],
		["EntityGenerator", "Gen", { PrototypeEntity: "Proto", InterArrivalTime: "Arr", NextComponent: "Sz" }],
	], { ...SIM, RunDuration: "100 h" });
	run(sm);
	near(sm.getDoubleValue("[Q].QueueLengthAverage"), pw * rho / (1 - rho), 0.05, "列の長さ");
	near(sm.getDoubleValue("[Pool].UnitsInUseAverage"), a, 0.01, "使用中の平均");
});

/** 分岐・組み立てを含む小さな工場 */
function factory(seed: string) {
	return build([
		["SimEntity", "Proto"], EXP("Arr", "10 s", 1), EXP("SvcA", "8 s", 2), EXP("SvcB", "15 s", 3),
		["DiscreteDistribution", "Pick", { UnitType: "DimensionlessUnit", RandomSeed: "4", ValueList: "1 2", ProbabilityList: "0.6 0.4" }],
		["Queue", "QA"], ["Queue", "QB"], ["EntitySink", "OutA"], ["EntitySink", "OutB"],
		["Server", "A", { WaitQueue: "QA", ServiceTime: "SvcA", NextComponent: "OutA" }],
		["Server", "B", { WaitQueue: "QB", ServiceTime: "SvcB", NextComponent: "OutB" }],
		["Branch", "Br", { NextComponentList: "A B", Choice: "Pick" }],
		["EntityGenerator", "Gen", { PrototypeEntity: "Proto", InterArrivalTime: "Arr", NextComponent: "Br" }],
	], { RunDuration: "50 h", GlobalSubstreamSeed: seed });
}

test("物は消えも増えもしない: 入った数 = 出た数 + 中に残っている数", () => {
	const sm = factory("0");
	run(sm);
	const v = (s: string) => sm.getDoubleValue(s);
	const made = v("[Gen].NumberGenerated"), out = v("[OutA].NumberAdded + [OutB].NumberAdded");
	const inside = v("[QA].QueueLength + [QB].QueueLength + [A].NumberInProgress + [B].NumberInProgress");
	assert.ok(made > 15000);
	assert.equal(made, out + inside);
});

test("同じ種なら事象の順番まで同じ、違う種なら違う", () => {
	const a = run(factory("0"), true), b = run(factory("0"), true), c = run(factory("1"), true);
	assert.deepEqual(a, b);
	assert.notEqual(a.crc, c.crc);
});
