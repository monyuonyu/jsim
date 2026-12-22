// Java 版の試験 com.jaamsim.probability.* と TestStatistics を移したもの。
// Java 版は「標本の平均 ÷ 分布が答える平均」を見るが、両方が同じ間違いをすると気付けないので、教科書の式の値とも比べる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { build, run, near } from "./lib/run.ts";
import type { JaamSimModel } from "../src/jaamsim/internal.ts";
import { Distribution, BooleanSelector } from "../src/jaamsim/internal.ts";
import { EventManager, ProcessTarget } from "../src/jaamsim/events/EventManager.ts";
import { SampleStatistics } from "../src/jaamsim/Statistics/SampleStatistics.ts";
import { TimeBasedStatistics } from "../src/jaamsim/Statistics/TimeBasedStatistics.ts";
import { SampleFrequency } from "../src/jaamsim/Statistics/SampleFrequency.ts";
import { TimeBasedFrequency } from "../src/jaamsim/Statistics/TimeBasedFrequency.ts";

class Sampler extends ProcessTarget {
	constructor(private readonly f: () => void) { super(); }
	getDescription() { return "標本"; }
	process() { this.f(); }
}
const N = 1000000;
const gam = (z: number): number => z < 0.5 ? Math.PI / (Math.sin(Math.PI * z) * gam(1 - z))
	: (() => { const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
		let x = 0.99999999999980993; z -= 1; g.forEach((c, i) => { x += c / (z + i + 1); }); const t = z + 7.5;
		return Math.sqrt(2 * Math.PI) * t ** (z + 0.5) * Math.exp(-t) * x; })();

function make(sm: JaamSimModel, type: string, inputs: Record<string, string>): Distribution {
	const name = "D" + type + Math.floor(performance.now() * 1000);
	sm.defineEntity(type, name);
	for (const [k, v] of Object.entries({ UnitType: "DimensionlessUnit", ...inputs })) sm.setInput(name, k, v);
	const e = sm.getEntity(name) as unknown as Distribution;
	e.validate();
	e.earlyInit();
	return e;
}

const p4 = Math.PI / 4;
const llMean = 10 * p4 / Math.sin(p4), llSq = 100 * (Math.PI / 2) / Math.sin(Math.PI / 2);
const wbMean = 10 * gam(1.5);
// 種類、入力、教科書の平均、教科書の標準偏差、許す差（Java 版の試験と同じ。対数正規の標準偏差だけ Java 版は 3%）
const CASES: [string, Record<string, string>, number, number, number][] = [
	["BetaDistribution", { AlphaParam: "2.0", BetaParam: "2.0", RandomSeed: "0" }, 0.5, Math.sqrt(1 / 20), 0.01],
	["BinomialDistribution", { NumberOfTrials: "10", Probability: "0.4", RandomSeed: "0" }, 4, Math.sqrt(2.4), 0.01],
	["ContinuousDistribution", { ValueList: "1.0 3.0 5.0 10.0", CumulativeProbabilityList: "0.0 0.5 0.8 1.0", RandomSeed: "1" },
		3.7, Math.sqrt(0.5 * 13 / 3 + 0.3 * 49 / 3 + 0.2 * 175 / 3 - 3.7 ** 2), 0.01],
	["DiscreteDistribution", { ValueList: "1.0 3.0 10.0", ProbabilityList: "0.5 0.3 0.2", RandomSeed: "1" }, 3.4, Math.sqrt(0.5 + 2.7 + 20 - 3.4 ** 2), 0.01],
	["DiscreteUniformDistribution", { MinValue: "3", MaxValue: "8", RandomSeed: "0" }, 5.5, Math.sqrt(35 / 12), 0.01],
	["ErlangDistribution", { Mean: "10.0", Shape: "2", RandomSeed: "0" }, 10, 10 / Math.SQRT2, 0.01],
	["ExponentialDistribution", { Mean: "10.0", RandomSeed: "0" }, 10, 10, 0.01],
	["GammaDistribution", { Mean: "10.0", Shape: "2.0", RandomSeed: "1" }, 10, 10 / Math.SQRT2, 0.01],
	["GammaDistribution", { Mean: "10.0", Shape: "0.5", RandomSeed: "1" }, 10, 10 * Math.SQRT2, 0.005],
	["GeometricDistribution", { Probability: "0.4", RandomSeed: "0" }, 1.5, Math.sqrt(0.6) / 0.4, 0.01],
	["LogLogisticDistribution", { Scale: "10.0", Shape: "4.0", RandomSeed: "0" }, llMean, Math.sqrt(llSq - llMean ** 2), 0.01],
	["LogNormalDistribution", { NormalMean: "1.0", NormalStandardDeviation: "0.2", RandomSeed: "1" },
		Math.exp(1.02), Math.exp(1.02) * Math.sqrt(Math.exp(0.04) - 1), 0.01],
	["NegativeBinomialDistribution", { SuccessfulTrials: "3", Probability: "0.4", RandomSeed: "0" }, 4.5, Math.sqrt(1.8) / 0.4, 0.01],
	["NormalDistribution", { Mean: "10.0", StandardDeviation: "2.0", RandomSeed: "0" }, 10, 2, 0.01],
	["PoissonDistribution", { Mean: "10.0", RandomSeed: "0" }, 10, Math.sqrt(10), 0.01],
	["TriangularDistribution", { MinValue: "2.0", MaxValue: "5.0", Mode: "4.0", RandomSeed: "0" }, 11 / 3, Math.sqrt(7 / 18), 0.01],
	["UniformDistribution", { MinValue: "2.0", MaxValue: "5.0", RandomSeed: "0" }, 3.5, 3 / Math.sqrt(12), 0.01],
	["WeibullDistribution", { Scale: "10.0", Shape: "2.0", RandomSeed: "0" }, wbMean, Math.sqrt(100 - wbMean ** 2), 0.01],
	["WeibullDistribution", { Scale: "10.0", Shape: "2.0", Location: "100.0", RandomSeed: "0" }, 100 + wbMean, Math.sqrt(100 - wbMean ** 2), 0.01],
];
for (const [type, inputs, mean, sd, tol] of CASES)
	test(`${type} ${JSON.stringify(inputs)}: 100 万個の平均とばらつき`, () => {
		const d = make(build([]), type, inputs);
		let total = 0;
		// 乱数の部品は、事象の実行中でないと新しい値を引かない（画面に値を出すだけで乱数が進まないように）
		const em = new EventManager("分布の試験");
		em.scheduleProcessExternal(0, 0, true, new Sampler(() => { for (let i = 0; i < N; i++) total += d.getNextSample(0); }), null);
		em.resumeTicks(Number.MAX_SAFE_INTEGER);
		near(d.getSampleMean(0), total / N, 1e-9, "集計した平均");
		near(d.getSampleMean(0), d.getMeanValue(0), tol, "平均");
		near(d.getSampleStandardDeviation(0), d.getStandardDeviation(0), tol, "標準偏差");
		near(d.getMeanValue(0), mean, 1e-9, "分布が答える平均と教科書");
		near(d.getStandardDeviation(0), sd, 1e-9, "分布が答える標準偏差と教科書");
	});

test("BooleanSelector: 指定した割合で真になる（TestBooleanSelector）", () => {
	const sm = build([]);
	for (const p of [1, 0, 0.01, 0.25, 0.5, 0.75001, 0.99]) {
		sm.defineEntity("BooleanSelector", "B" + p * 1e5);
		sm.setInput("B" + p * 1e5, "RandomSeed", "1");
		sm.setInput("B" + p * 1e5, "TrueProbability", String(p));
		const b = sm.getEntity("B" + p * 1e5) as unknown as BooleanSelector;
		b.validate();
		b.earlyInit();
		let n = 0;
		for (let i = 0; i < N; i++) if (b.getNextValue()) n++;
		if (p === 0 || p === 1) assert.equal(n, p * N);
		else assert.ok(Math.abs(n / N - p) < 0.001);
	}
});

test("式の中の分布の関数と、分布の部品が同じ値を出す（TestDistributionFunctions）", () => {
	const T: [string, string, Record<string, string>][] = [
		["Beta", "beta(2, 1, 1, 0)", { AlphaParam: "2", BetaParam: "1", Scale: "1" }],
		["Binomial", "binomial(10, 0.4, 0)", { NumberOfTrials: "10", Probability: "0.4" }],
		["DiscreteUniform", "discreteUniform(3, 8, 0)", { MinValue: "3", MaxValue: "8" }],
		["Erlang", "erlang(10, 2, 0)", { Mean: "10", Shape: "2" }],
		["Exponential", "exponential(10, 0)", { Mean: "10" }],
		["Gamma", "gamma(10, 2, 0)", { Mean: "10", Shape: "2" }],
		["Geometric", "geometric(0.4, 0)", { Probability: "0.4" }],
		["LogLogistic", "loglogistic(10, 4, 0)", { Scale: "10", Shape: "4" }],
		["LogNormal", "lognormal(1, 1, 0.2, 0)", { Scale: "1", NormalMean: "1", NormalStandardDeviation: "0.2" }],
		["NegativeBinomial", "negativeBinomial(3, 0.4, 0)", { SuccessfulTrials: "3", Probability: "0.4" }],
		["Normal", "normal(10, 2, 0)", { Mean: "10", StandardDeviation: "2" }],
		["Poisson", "poisson(10, 0)", { Mean: "10" }],
		["Triangular", "triangular(2, 4, 5, 0)", { MinValue: "2", Mode: "4", MaxValue: "5" }],
		["Uniform", "uniform(2, 5, 0)", { MinValue: "2", MaxValue: "5" }],
		["Weibull", "weibull(10, 2, 0)", { Scale: "10", Shape: "2" }],
	];
	const sm = build([
		["SimEntity", "Proto"], ["EntitySink", "Sink"], ["Assign", "A", { NextComponent: "Sink" }],
		...T.map(([n, , i]): [string, string, Record<string, string>] => [n + "Distribution", n, { UnitType: "DimensionlessUnit", RandomSeed: "0", ...i }]),
		["EntityGenerator", "Gen", { PrototypeEntity: "Proto", InterArrivalTime: "1 s", MaxNumber: "10", NextComponent: "A" }],
	], { RunDuration: "10 s" });
	sm.setInput("A", "AttributeDefinitionList", T.map(([n]) => `{ d${n} 0 } { s${n} 0 }`).join(" "));
	sm.setInput("A", "AttributeAssignmentList", T.map(([n, f]) => `{ 'this.d${n} = this.d${n} + abs(${f} - [${n}].Value)' } { 'this.s${n} = this.s${n} + 1' }`).join(" "));
	run(sm);
	assert.equal(sm.getSimTime(), 10);
	for (const [n] of T) {
		assert.equal(sm.getDoubleValue(`[A].s${n}`), 10, n);
		assert.equal(sm.getDoubleValue(`[A].d${n}`), 0, n);
	}
});

const eq = (a: number, b: number) => near(a, b, 1e-9, "値");
test("統計の 4 種類（TestStatistics）", () => {
	const s = new SampleStatistics();
	for (const v of [5, 3, 8, -1, 2]) s.addValue(v);
	assert.deepEqual([s.getCount(), s.getMin(), s.getMax(), s.getSum(), s.getSumSquared()], [5, -1, 8, 17, 103]);
	eq(s.getMean(), 3.4); eq(s.getMeanSquared(), 20.6); eq(s.getVariance(), 11.3); eq(s.getStandardDeviation(), Math.sqrt(11.3));

	const t = new TimeBasedStatistics();
	t.addValue(0, 2); t.clear();
	for (const [a, b] of [[2, 5], [4, 3], [5, 8], [8, -1], [9, 2]]) t.addValue(a, b);
	assert.deepEqual([t.getMin(), t.getMax(), t.getSum(12), t.getSumSquared(12)], [-1, 8, 42, 264]);
	eq(t.getMean(12), 4.2); eq(t.getMeanSquared(12), 26.4); eq(t.getVariance(12), 8.76); eq(t.getStandardDeviation(12), Math.sqrt(8.76));

	const f = new SampleFrequency(2, 7);
	for (const v of [5, 3, 8, -1, 2, 3, 5, 3]) f.addValue(v);
	assert.deepEqual([f.getCount(), f.getMin(), f.getMax(), f.getBinCount(3)], [8, -1, 8, 3]);
	eq(f.getBinFraction(3), 0.375);
	assert.deepEqual(f.getBinValues(), [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
	assert.deepEqual(f.getBinCounts(), [1, 0, 0, 1, 3, 0, 2, 0, 0, 1]);

	const g = new TimeBasedFrequency(2, 7);
	g.addValue(0, 1); g.clear();
	for (const [a, b] of [[2, 5], [3, 3], [5, 8], [8, -1], [9, 2], [11, 3], [15, 5], [16, 3]]) g.addValue(a, b);
	eq(g.getTotalTime(22), 20); eq(g.getBinTime(22, 3), 12); eq(g.getBinFraction(22, 3), 0.6);
	assert.deepEqual([g.getMin(), g.getMax(), g.getBinValues().length], [-1, 8, 10]);
	eq(g.getBinTimes(22)[0], 1); eq(g.getBinTimes(22)[4], 12); eq(g.getBinTimes(22)[9], 3); eq(g.getBinFractions(22)[9], 0.15);
});
