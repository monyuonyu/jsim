// 誤りの文の辞書: 元の英語が計算の部分に実際にあり、埋める所（%s など）の種類と順番が訳でも同じ
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ja = JSON.parse(readFileSync("src/i18n/ja.json", "utf8")) as Record<string, string>;
const code = readdirSync("src/jaamsim", { recursive: true, withFileTypes: true }).filter(f => f.name.endsWith(".ts")).map(f => readFileSync(join(f.parentPath, f.name), "utf8")).join("\n");
/** コードの中の文字列。+ でつないだ物は 1 つにする */
const texts = new Set([...code.matchAll(/"(?:[^"\\\n]|\\.)*"(?:\s*\+\s*"(?:[^"\\\n]|\\.)*")*/g)].map(m => { try { return (0, eval)(m[0]) as string; } catch { return ""; } }));
const holes = (s: string) => [...s.replace(/%%/g, "").matchAll(/%(\d+\$)?([a-zA-Z])/g)].map((m, i) => [m[1] ? Number(m[1].slice(0, -1)) : i + 1, m[2]] as const).filter(h => h[1] !== "n").sort((a, b) => a[0] - b[0]).map(h => h[1]);

test("訳の元の文は、どれもコードの中にある", () => {
	assert.deepEqual(Object.keys(ja).filter(k => !texts.has(k)), []);
});
test("埋める所の種類と順番が、訳でも同じ", () => {
	for (const [k, v] of Object.entries(ja)) assert.deepEqual(holes(v), holes(k), k);
});
test("つないでいない部品の誤りは、画面の言葉で直し方を言う", async () => {
	const file = "../app/src/messages.ts"; // 辞書（JSON）の読み方が画面側と違うので、型の確認には入れない
	const { plain } = (await import(file)) as { plain(errors: string): string };
	const said = plain("入力の誤り - プロセッサ1: 設定「NextComponent」が空。入れる必要がある\n入力の誤り - プロセッサ1: 設定「NextComponent」が空。入れる必要がある\n入力の誤り - 作業台: 設定「ServiceTime」が空。入れる必要がある");
	assert.equal(said, "「プロセッサ1」が、まだ次の部品につながっていません。A キーを押しながら、次の部品へドラッグしてください。\n作業台: 設定「処理時間」が空。入れる必要がある");
});
