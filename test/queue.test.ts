// 事象の待ち行列: でたらめな予約・取り消し・前倒しを大量に行い、「素朴だが明らかに正しい」やり方と順番を比べる
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventManager, EventHandle, ProcessTarget } from "../src/jaamsim/events/EventManager.ts";

class T extends ProcessTarget {
	constructor(readonly id: number, private readonly f: (id: number) => void) { super(); }
	getDescription() { return String(this.id); }
	process() { this.f(this.id); }
}
function rng(seed: number) {
	return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

test("でたらめな操作 200 通りで、素朴な並べ方と同じ順番になる", () => {
	for (let seed = 1; seed <= 200; seed++) {
		const r = rng(seed), em = new EventManager("t");
		// 素朴なやり方: 1 本の配列。FIFO は同じ時刻・優先度の最後の後ろ、LIFO は最初の前に差し込む
		const list: { t: number; p: number; id: number }[] = [];
		const handles = new Map<number, EventHandle>(), got: number[] = [], want: number[] = [];
		let next = 0;
		const add = () => {
			const id = next++, dt = Math.floor(r() * 4), p = Math.floor(r() * 3), fifo = r() < 0.6, t = EventManager.simTicks() + dt;
			let i = 0;
			while (i < list.length && (list[i].t < t || (list[i].t === t && (list[i].p < p || (fifo && list[i].p === p))))) i++;
			list.splice(i, 0, { t, p, id });
			const h = new EventHandle();
			handles.set(id, h);
			EventManager.scheduleTicks(dt, p, fifo, new T(id, step), h);
		};
		const step = (id: number) => {
			got.push(id);
			if (list.length > 0 && list[0].id === id) want.push(list.shift()!.id);
			else want.push(-1);
			act();
		};
		const act = () => {
			for (let n = Math.floor(r() * 4); n > 0 && next < 400; n--) add();
			if (list.length > 0 && r() < 0.3) {
				const k = Math.floor(r() * list.length), [x] = list.splice(k, 1), h = handles.get(x.id)!;
				assert.equal(h.isScheduled(), true);
				if (r() < 0.5) EventManager.killEvent(h);
				else { list.unshift(x); EventManager.interruptEvent(h); }  // その場で step が呼ばれる
				assert.equal(h.isScheduled(), false);
			}
		};
		em.scheduleProcessExternal(0, 0, true, new T(-1, () => { for (let i = 0; i < 20; i++) add(); }), null);
		em.resumeTicks(Number.MAX_SAFE_INTEGER);
		assert.deepEqual(got, want, `種 ${seed}`);
		assert.equal(list.length, 0);
	}
});

test("同じ時刻に 20 万件重なっていても、取り消しが遅くならない", () => {
	// 束を 1 本の鎖でつなぐやり方だと、後ろから取り消すたびに先頭からたどるので、200 億回ほどの手間になる
	const em = new EventManager("t"), hs: EventHandle[] = [];
	let ran = 0;
	em.scheduleProcessExternal(0, 0, true, new T(0, () => {
		for (let i = 0; i < 200000; i++) {
			const h = new EventHandle();
			hs.push(h);
			EventManager.scheduleTicks(10, 5, true, new T(i, () => { ran++; }), h);
		}
		for (let i = hs.length - 1; i >= 1000; i--) EventManager.killEvent(hs[i]);
	}), null);
	const t0 = performance.now();
	em.resumeTicks(Number.MAX_SAFE_INTEGER);
	assert.equal(ran, 1000);
	assert.ok(performance.now() - t0 < 5000);
});

test("予約の一覧は実行される順に並ぶ", () => {
	const em = new EventManager("t");
	const add = (t: number, p: number, fifo: boolean, id: number) => em.scheduleProcessExternal(t, p, fifo, new T(id, () => {}), null);
	add(10, 5, true, 1); add(10, 5, false, 2); add(10, 1, true, 3); add(5, 9, true, 4); add(10, 5, true, 5);
	assert.deepEqual(em.getEventDataList().map(e => e.description), ["4", "3", "2", "1", "5"]);
});
