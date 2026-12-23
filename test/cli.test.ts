// コマンド（bin/jsim.mjs）を、利用者と同じように別のプロセスとして動かして確かめる
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jsim-コマンド 試験-")), at = (n: string) => join(dir, n);
function jsim(args: string[], input = ""): { code: number | null; out: string; err: string } {
	const r = spawnSync(process.execPath, ["bin/jsim.mjs", ...args], { input, encoding: "utf8", timeout: 120_000 });
	assert.doesNotMatch(r.stdout + r.stderr, /\bundefined\b|\bNaN\b|\n\s+at .*:\d+/, args.join(" "));
	return { code: r.status, out: r.stdout, err: r.stderr };
}
/** うまく終わるはずの物。出た文を返す */
function ok(...args: string[]): string {
	const r = jsim(args);
	assert.equal(r.code, 0, `${args.join(" ")}\n${r.out}${r.err}`);
	return r.out;
}
const json = (...args: string[]) => JSON.parse(ok(...args, "--json"));
const sample = (name: string): string => { ok("new", at(name), "--sample", "basic", "--force"); return at(name); };

before(() => { jsim(["--help"]); });  // 組み立てが要れば、ここで済ませる

test("どの命令にも説明がある", () => {
	const names = [...ok("--help").matchAll(/^ {2}([a-z]+) {2,}/gm)].map(m => m[1]);
	assert.ok(names.length >= 20);
	for (const n of names) assert.match(ok(n, "--help"), new RegExp(`^jsim ${n}\\b`));
});

test("空のモデルから、行を組み立てて流す", () => {
	const f = at("新しい行.cfg");
	ok("new", f);
	assert.equal(jsim(["run", f]).code, 1);  // 部品が無い
	ok("add", f, "source", "入荷", "--at", "0,0", "--set", "InterArrivalTime=exp 60 s");
	ok("add", f, "queue", "置き場", "--from", "入荷");
	assert.equal(jsim(["check", f, "--strict"]).code, 1);  // 取る部品が無い
	ok("add", f, "processor", "検品", "--from", "置き場", "--set", "ServiceTime=tri 20 30 50 s");
	ok("add", f, "sink", "出荷", "--from", "検品");
	assert.deepEqual(json("check", f), { errors: 0, warnings: 0, issues: [] });
	const r = json("run", f, "--hours", "8", "--warmup", "1");
	const by = Object.fromEntries(r.objects.map((o: { name: string }) => [o.name, o]));
	assert.ok(Math.abs(r.per_hour - 60) < 10, `1 時間に ${r.per_hour}`);
	assert.ok(Math.abs(by["検品"].utilization - 0.55) < 0.1, `稼働率 ${by["検品"].utilization}`);
});

test("同じ乱数なら同じ結果、違う乱数なら違う結果", () => {
	const f = sample("乱数.cfg"), run = (s: string) => ok("run", f, "--hours", "2", "--seed", s, "--json");
	assert.equal(run("3"), run("3"));
	assert.notEqual(run("3"), run("4"));
});

test("設定を変える・読む・元の中身を残す", () => {
	const f = sample("設定.cfg"), old = readFileSync(f, "utf8");
	ok("set", f, "プロセッサ1.ServiceTime=uniform 5 9 min", "--dry-run");
	assert.equal(readFileSync(f, "utf8"), old);
	ok("set", f, "プロセッサ1.ServiceTime=uniform 5 9 min");
	assert.match(ok("get", f, "プロセッサ1", "ServiceTime"), /uniform 5 9 min/);
	assert.equal(readFileSync(f + ".bak", "utf8"), old);
	const d = jsim(["diff", f + ".bak", f]);
	assert.equal(d.code, 1);
	assert.match(d.out, /プロセッサ1/);
	assert.equal(jsim(["diff", f, f]).code, 0);
});

test("時間の設定が式や別の部品の値でも、そのまま読めて、写しても残る", () => {
	const f = sample("式.cfg");
	ok("set", f, "プロセッサ1.ServiceTime='3[s] + 4[s]'");
	assert.match(ok("get", f, "プロセッサ1", "ServiceTime"), /3\[s\] \+ 4\[s\]/);
	ok("info", f);
	assert.doesNotMatch(ok("exp", f, "--list"), /プロセッサ1\.ServiceTime/);
	const r = json("run", f, "--hours", "1");
	assert.ok(r.per_hour > 0);
});

test("つなぐ・外す・動かす・名前を変える・消す", () => {
	const f = sample("直す.cfg");
	const links = () => (json("info", f).links as [string, string][]).map(l => l.join("→"));
	ok("disconnect", f, "コンベヤ1", "シンク1");
	assert.ok(!links().includes("コンベヤ1→シンク1"));
	assert.equal(jsim(["check", f]).code, 1);
	ok("connect", f, "コンベヤ1", "シンク1");
	ok("rename", f, "コンベヤ1", "搬送");
	assert.ok(links().includes("搬送→シンク1"));
	ok("move", f, "シンク1", "9,-2", "--rot", "90");
	const sink = json("info", f).objects.find((o: { name: string }) => o.name === "シンク1");
	assert.deepEqual([sink.x, sink.y, sink.rotation_deg], [9, -2, 90]);
	ok("rm", f, "プロセッサ2");
	assert.ok(links().every(l => !l.includes("プロセッサ2")));
	ok("run", f, "--hours", "1");
});

test("まとめて直す時、1 つでも誤りなら何も書かない", () => {
	const f = sample("まとめ.cfg"), old = readFileSync(f, "utf8");
	const good = { tool: "place_object", input: { type: "processor", name: "検品", x: 1, y: 4 } };
	const bad = jsim(["edit", f, "-"], JSON.stringify([good, { tool: "connect", input: { from: "検品", to: "無い物" } }]));
	assert.equal(bad.code, 1);
	assert.equal(readFileSync(f, "utf8"), old);
	assert.equal(jsim(["edit", f, "-"], JSON.stringify([good])).code, 0);
	assert.match(ok("info", f), /検品/);
});

test("実験の結果は、使うコアの数によらず同じ", () => {
	const f = sample("実験.cfg");
	const run = (jobs: string, csv: string) => { ok("exp", f, "--reps", "4", "--hours", "1", "--vary", "プロセッサ1.ServiceTime.Mode=9,12", "--jobs", jobs, "-o", at(csv)); return readFileSync(at(csv), "utf8"); };
	assert.equal(run("1", "1.csv"), run("3", "3.csv"));
});

test("詰まりの理由・時間の並び・結果の表", () => {
	const f = sample("詰まり.cfg");
	ok("set", f, "プロセッサ1.ServiceTime=30 s", "プロセッサ2.ServiceTime=30 s");
	assert.match(ok("why", f, "--hours", "2"), /プロセッサ/);
	assert.equal(json("timeline", f, "--hours", "2", "--every", "0.5").length, 4);
	ok("run", f, "--hours", "1", "-o", at("結果.csv"));
	assert.ok(readFileSync(at("結果.csv"), "utf8").split("\n").length > 6);
});

test("報告書は 1 枚の HTML で、run と同じ数が入り、名前の記号も文字のまま出る", () => {
	const f = sample("報告.cfg"), out = at("報告.html");
	ok("set", f, "プロセッサ1.ServiceTime=tri 20 25 30 s");
	ok("rename", f, "コンベヤ1", "<b>線&1");
	const r = json("report", f, "-o", out, "--no-picture", "--title", "<script>題"), html = readFileSync(out, "utf8");
	assert.equal(r.per_hour, json("run", f).per_hour);
	assert.match(html, new RegExp(`<strong>${r.per_hour.toFixed(1)}<`));
	assert.ok(r.findings.some((x: { advice?: string }) => x.advice !== undefined && html.includes(x.advice)));
	assert.doesNotMatch(html, /<script>題|<b>線|undefined|NaN|(src|href)="(?!data:)/);
	assert.equal(jsim(["report", f, "-o", f]).code, 2);
	assert.match(readFileSync(f, "utf8"), /プロセッサ1/);
});

test("誤りは、終了コードと日本語の文で返す", () => {
	const f = sample("誤り.cfg");
	const cases: [string[], number, RegExp][] = [
		[["ruun"], 2, /run のこと/],
		[["set", f], 2, /使い方/],
		[["set", f, "プロセッサ1.ServiceTim=1 s"], 2, /ServiceTime のこと/],
		[["set", f, "プロセッサ1.ServiceTime=tri 1 2 s"], 2, /3 個/],
		[["set", f, "プロセッサ1.ServiceTime=-5 s"], 1, /入れられない/],
		[["get", f, "プロセッサ9"], 2, /プロセッサ/],
		[["info", at("無い.cfg")], 4, /ファイルが無い/],
		[["run", f, "--hours", "abc"], 2, /hours/],
		[["new", f], 4, /--force/],
	];
	for (const [args, code, text] of cases) {
		const r = jsim(args);
		assert.match(r.err + r.out, text, args.join(" "));
		assert.equal(r.code, code, `${args.join(" ")}\n${r.err}`);
	}
	writeFileSync(at("壊れ.cfg"), "これは モデル では ない {");
	assert.notEqual(jsim(["info", at("壊れ.cfg")]).code, 0);
	assert.ok(!existsSync(at("壊れ.cfg.bak")));
});
