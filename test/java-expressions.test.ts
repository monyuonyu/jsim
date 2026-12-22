// Java 版の試験 com.jaamsim.input.TestExpParser の式を移したもの（本物の部品と単位の上で評価する）
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "./lib/run.ts";
import { ExpEvaluator, ExpParser, ExpResType, type ExpResult } from "../src/jaamsim/internal.ts";

const sm = build([
	["DisplayEntity", "foo", { AttributeDefinitionList: `{ foo 4 } { arg 0 } { blarg '{ { 0 }, { 0 } }' } { map '{ "bar" = 0 }' }` }],
	["DisplayEntity", "bar", { AttributeDefinitionList: `{ bar 3 } { nums '{1, 2, 3, 42}' } { names '{"foo", "bar"}' }
		{ m1 '{"one" = 1, "two" = 2, "everything" = 42}' } { dist '{"near" = 1[m], "far" = 42[km], "middling" = 4[m]}' }`.replace(/\s+/g, " ") }],
]);
const self = sm.getEntity("foo")!;
const ev = (s: string): ExpResult => ExpEvaluator.evaluateExpression(ExpParser.parseExpression(ExpEvaluator.getParseContext(self, s), s), self, 0);
function plain(r: ExpResult): unknown {
	if (r.type === ExpResType.NUMBER) return r.value;
	if (r.type === ExpResType.STRING) return r.stringVal;
	if (r.type === ExpResType.ENTITY) return r.entVal;
	if (r.type === ExpResType.COLLECTION) {
		const out: unknown[] = [];
		for (const it = r.colVal!.getIter(); it.hasNext();) out.push(plain(r.colVal!.index(it.nextKey()!)));
		return out;
	}
	return "関数";
}

const CASES: [string, unknown][] = [
	["2*5 + 3*5*(3-1)+2", 42], ["max(3, 42)", 42], ["min(3, 42, -5, 602)", -5], ["null", null], ["max(3, 42, -5, 602)", 602],
	["indexOfMin(3, 42, -5, 602)", 3], ["indexOfMax(3, 42, -5, 602)", 4], ["abs(-42)", 42], ["abs(+42)", 42], ["[foo].foo*[bar].bar", 12],
	["50/2/5", 5], ["2^2^3", 256], ["1 + 2^2*4 + 2*[foo].foo", 25], ["1 + 2^(2*4) + 2", 259], ["2----2", 4], ["2---+-2", 4], ["-1+1", 0],
	["(((((1+1)))*5))", 10], ["!42", 0], ["!0", 1], ["42 == 42", 1], ["42 == 41", 0], ["42 != 42", 0], ["42 != 41", 1],
	["42 || 0", 1], ["0 || 42", 1], ["0 || 0", 0], ["42 && 0", 0], ["0 && 42", 0], ["1 && 2", 1], ["!(1&&42)", 0], ["!!(1&&42)", 1],
	["42<41", 0], ["41<42", 1], ["42>41", 1], ["41>42", 0], ["42<=41", 0], ["41<=42", 1], ["42>=41", 1], ["41>=42", 0], ["42>=42", 1], ["42<=42", 1],
	["42>42", 0], ["42<42", 0], ["1==0?42:24", 24], ["1==1?42:24", 42],
	["[bar].m1(\"two\")", 2], ["[bar].m1(\"everything\")", 42], ["[bar].nums(4)", 42], ["maxCol([bar].nums)", 42], ["indexOfMaxCol([bar].nums)", 4],
	["minCol([bar].nums)", 1], ["indexOfMinCol([bar].nums)", 1], ["indexOf([bar].nums, 42)", 4], ["indexOf([bar].m1, 42)", "everything"],
	["[bar].names(2)", "bar"], ["maxCol([bar].dist)", 42000], ["indexOfMaxCol([bar].dist)", "far"], ["size([bar].nums)", 4],
	["{1, 2, 3, 4}(2)", 2], ["{\"foo\" = 10, \"bar\" = 42}(\"bar\")", 42], ["{\"foo\", \"bar\", \"baz\"}(3)", "baz"],
	["{1, 2, 3} + {4, 5, 42}", [1, 2, 3, 4, 5, 42]], ["{1, 2, 3, 4, 5} + 42", [1, 2, 3, 4, 5, 42]],
	["\"stringly\"", "stringly"], ["\"stri\" + \"ngly\"", "stringly"], ["\"str\" + \"ing\" +  \"ly\"", "stringly"],
	["format(\"stri%s%s\", \"ng\",\"ly\")", "stringly"], ["\"str\" + 5", "str5.0"], ["format(\"%.0f\",42[km]/1[m])", "42000"],
	["|x|(2*x)", "関数"], ["|x|(2*x)(21)", 42], ["|x,y|(|z|(x*y*z)(2))(3,7)", 42], ["|x,y|(x*y)(2,21)", 42],
	["map(|x|(x*2), {1, 2, 3, 21})", [2, 4, 6, 42]], ["map(|x, key|(key*2), {1, 2, 3, 21})", [2, 4, 6, 8]],
	["filter(|x|(x>20), {1, 2, 3, 21, 5, 42})", [21, 42]], ["filter(|x, key|(key > 3), {1, 2, 3, 21, 5, 42})", [21, 5, 42]],
	["filter(|x|(x>20), map(|x|(x*2), {1, 2, 3, 11, 5, 21}))", [22, 42]], ["reduce(|val, accum|(val + accum), 0, {1,2,3,4,32})", 42],
	["reduce(|val, accum|(val * accum), 1, {1,2,3,4,5})", 120], ["sort( |x, y|(x<y), {5,2,3,42,4,1} )", [1, 2, 3, 4, 5, 42]],
	["x = 2; y = x*3; z = 7; y*z", 42], ["array = {1,2,4,21}; mapped = map(|x|(x*2), array); filter(|x|(x>20), mapped)", [42]],
	["recFact = |val, rec| ( (val < 1) ? 1 : val * rec(val-1, rec) ); fact = |val|( recFact(val, recFact) ); fact(6)", 720],
	["thresh = 3; num = 12; recFib = |val, rf| ( (val < thresh) ? 1 : (rf(val-2, rf) + rf(val-1, rf)) ); fib = |val| (recFib(val, recFib) ); fib(num)", 144],
	["range(5)", [1, 2, 3, 4, 5]], ["range(10, 15)", [10, 11, 12, 13, 14, 15]], ["range(2, 1)", []],
	["1[km] + 1[m]", 1001], ["1[h] + 1[min] + 5[s]", 3665], ["max(1[h], 1[s])", 3600], ["6*1[km]", 6000], ["1[m]/1[s]", 1], ["5[m]*1[km]", 5000], ["5[m]/1[m]", 5],
];
for (const [s, want] of CASES) test(`式 ${s}`, () => assert.deepEqual(plain(ev(s)), want));

test("刻みつきの range", () => {
	const got = plain(ev("range(1, 2, 0.2)")) as number[];
	assert.equal(got.length, 6);
	got.forEach((v, i) => assert.ok(Math.abs(v - (1 + 0.2 * i)) < 1e-5));
});
test("単位の種類が正しく付く", () => {
	for (const [s, u] of [["1[km] + 1[m]", "DistanceUnit"], ["1[m]/1[s]", "SpeedUnit"], ["5[m]*1[km]", "AreaUnit"], ["5[m]/1[m]", "DimensionlessUnit"]])
		assert.equal((ev(s).unitType as unknown as { name: string }).name.replace(/^_/, ""), u);
});
test("誤りになるべき式は誤りになる", () => {
	for (const s of ["1[h] + 1[m]", "1[parsec]", "recFunc = |val, rec| ( rec(val, rec) ); recFunc(2, recFunc)"]) assert.throws(() => ev(s), s);
});
test("代入（数・配列の中・表の中）", () => {
	for (const [s, v] of [["[foo].arg = 40 + 2", 42], ["[foo].blarg(2)(3 + 2) = 40 + 5", 45], ["[foo].map(\"bar\") = 42", 42]] as [string, number][]) {
		const a = ExpParser.parseAssignment(ExpEvaluator.getParseContext(self, s), s);
		assert.equal(ExpEvaluator.evaluateExpression(a, self, 0).value, v);
		assert.equal(plain(ev(s.slice(0, s.indexOf(" = ")))), v);  // 書き込んだ値を読み直す
	}
});
