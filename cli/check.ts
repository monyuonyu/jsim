/* 流す前の検査（KiCad の ERC のような物）。直すべき所を「誤り」と「注意」で挙げる */
import { Entity as EntityClass, type Entity } from "../src/jaamsim/internal.ts";
import type { Model } from "./model.ts";

export interface Issue { level: "error" | "warning"; rule: string; parts: string[]; text: string }

/** 開いた時に読めなかった所。部品ごとの入力の抜けは engine.problems() で調べるので、入れない */
export function unread(m: Model): string[] {
	return [...new Set((m.warning ?? "").split("\n").map(l => l.trim()).filter(l => l !== "" && !l.startsWith("入力の誤り - ")).map(l => l.replace(/^(入力の)?誤り: /, "")))];
}

/** 式や設定の中で、ほかの部品を名指ししている所（つなぎ以外。信号・入れ物の型・送り先の式など） */
function mentions(m: Model): [Entity, Entity][] {
	const all = m.ops.visibleObjects(), byName = new Map<string, Entity>(all.map(e => [e.getName(), e])), out: [Entity, Entity][] = [];
	for (const e of m.engine.sm.getClonesOfIterator(EntityClass)) {
		const from = byName.get(e.getName());
		for (const i of e.getEditableInputs()) {
			if (i.isDefault()) continue;
			for (const w of i.getValueString().split(/[\s{}\[\]'"(),;=+*/<>!&|?:]+/)) {
				const to = byName.get(w) ?? byName.get(w.split(".")[0]);
				if (to !== undefined && to !== e) out.push([from ?? to, to]);
			}
		}
	}
	return out;
}

/** 流すのを止める誤り（入力が読めない・足りない） */
export function blockers(m: Model): Issue[] { return check(m).filter(i => i.level === "error"); }

export function check(m: Model): Issue[] {
	const { ops, engine } = m, out: Issue[] = [], all = ops.visibleObjects(), links = ops.links(), id = (e: Entity) => ops.defOf(e)!.id;
	const add = (level: Issue["level"], rule: string, parts: string[], text: string) => out.push({ level, rule, parts, text });
	for (const l of unread(m)) add("error", "input", [], l);
	// 誤り: 計算の側が「足りない・おかしい」と言う物。送り先の抜けは、分かる言葉にする
	const stuck = new Set<string>();
	for (const p of engine.problems()) {
		const at = p.indexOf(": "), name = p.slice(0, at), body = p.slice(at + 2);
		if (/「(NextComponent|NextComponentList)」/.test(body)) { stuck.add(name); add("error", "no-next", [name], `「${name}」の送り先が無い`); }
		else add("error", "input", [name], `「${name}」: ${body}`);
	}
	if (all.length === 0) {
		// 計算や流体だけの、流れの部品を使わないモデルもある
		const some = [...engine.sm.getClonesOfIterator(EntityClass)].some(e => !e.isPreDefined() && !e.isGenerated());
		if (out.length === 0) add(some ? "warning" : "error", "empty", [], some ? "流れの部品（ソース・待ち行列など）が無い" : "部品が 1 つも無い");
		return out;
	}
	// 注意: 流せるが、つなぎ忘れらしい物
	const near = mentions(m), known = new Set(near.map(([, to]) => to));
	const sends = new Map<Entity, Entity[]>(all.map(e => [e, links.filter(([a]) => a === e).map(([, b]) => b)])), gets = new Set(links.map(([, b]) => b));
	const flow = all.filter(e => !["resource", "pool", "resunit", "shape", "signal"].includes(id(e)));
	for (const e of flow) {
		const n = e.getName(), to = sends.get(e)!;
		if (stuck.has(n) || known.has(e) && !gets.has(e)) continue;
		if (!gets.has(e) && to.length === 0 && flow.length > 1) { add("warning", "isolated", [n], `「${n}」はどこにもつながっていない`); continue; }
		if (id(e) === "queue" && to.length === 0 && !near.some(([a, b]) => b === e && !links.some(([x]) => x === a))) add("warning", "no-next", [n], `「${n}」から品物を取る部品が無い（たまり続ける）`);
		if (id(e) !== "source" && id(e) !== "launcher" && !gets.has(e)) add("warning", "no-input", [n], `「${n}」に品物を送る部品が無い`);
	}
	const sources = flow.filter(e => ["source", "launcher"].includes(id(e))), sinks = flow.filter(e => id(e) === "sink");
	if (flow.length > 0 && sources.length === 0) add("warning", "no-source", [], "品物の出どころ（ソース）が無い");
	if (sources.length > 0 && sinks.length === 0) add("warning", "no-sink", [], "出口（シンク）が無い。品物が中にたまる");
	// 入口からたどって、出口に着くか。名指ししている所も、道とみなす
	const ways = new Map<Entity, Set<Entity>>(all.map(e => [e, new Set(sends.get(e))]));
	for (const [a, b] of near) { ways.get(a)?.add(b); ways.get(b)?.add(a); }
	if (sinks.length > 0) for (const s of sources) {
		const seen = new Set<Entity>([s]);
		for (const e of seen) for (const b of ways.get(e) ?? []) seen.add(b);
		if (!stuck.has(s.getName()) && stuck.size === 0 && !sinks.some(k => seen.has(k))) add("warning", "no-exit", [s.getName()], `「${s.getName()}」の品物は、どの出口にも着かないようだ`);
	}
	// 床の上での重なり（コンベヤは端が部品に掛かるのが普通なので、見ない）
	const boxes = all.filter(e => !["conveyor", "delay", "shape"].includes(id(e))).map(e => {
		const [x, y] = ops.position(e), z = e.getSize(), a = ops.rotation(e) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
		return { n: e.getName(), x, y, w: (z.x * c + z.y * s) / 2, d: (z.x * s + z.y * c) / 2 };
	});
	for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
		const a = boxes[i], b = boxes[j], dx = a.w + b.w - Math.abs(a.x - b.x), dy = a.d + b.d - Math.abs(a.y - b.y);
		if (dx > 0.02 && dy > 0.02) add("warning", "overlap", [a.n, b.n], `「${a.n}」と「${b.n}」が重なっている（${dx.toFixed(2)} × ${dy.toFixed(2)} m）`);
	}
	return out;
}
