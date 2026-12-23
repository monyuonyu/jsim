import { test } from "node:test";
import assert from "node:assert/strict";
import { covers, FloorMap, type Footprint } from "../app/src/labels.ts";

test("床の地図は、総当たりで調べた時と同じ答えになる", () => {
	let seed = 7;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const things: Footprint[] = Array.from({ length: 300 }, (_, i) => ({
		p: [rnd() * 80 - 40, rnd() * 60 - 30, 0], rz: rnd() * 7 - 3.5,
		// ときどき、細長いコンベヤと、ます目に入れない大きな建屋
		size: i % 50 === 0 ? [60, 50, 5] : i % 9 === 0 ? [20, 0.6, 0.7] : [0.5 + rnd() * 3, 0.5 + rnd() * 2, 1],
	}));
	const floor = new FloorMap(things);
	let taken = 0;
	for (const small of [false, true]) {
		const all = small ? things.filter(o => o.size[0] < 60) : things, map = small ? new FloorMap(all) : floor;
		for (let k = 0; k < 3000; k++) {
			const me = all[k % all.length], x = rnd() * 90 - 45, y = rnd() * 70 - 35;
			const slow = all.some(o => o !== me && covers(o, x, y));
			assert.equal(map.taken(me, x, y), slow);
			if (small && slow) taken++;
		}
	}
	assert.ok(taken > 100 && taken < 2900, `ふさがっている点 ${taken}`);
});
