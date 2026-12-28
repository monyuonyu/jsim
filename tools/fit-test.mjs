// 「全体」の試験: 部品が 1 つでも多くても、描いた形（門やランプも）が画面に収まる: node tools/fit-test.mjs [URL] [絵.png]
import { launch, URL_DEV } from "./browser.mjs";
const b = await launch(), p = await b.newPage({ viewport: { width: 1600, height: 900 } });
await p.goto(process.argv[2] ?? URL_DEV); await p.waitForFunction(() => window.jsim?.view);
let ng = 0;
const ok = (n, c, info = "") => { console.log((c ? "  OK  " : "  NG  ") + n + (c ? "" : `（${info}）`)); if (!c) ng++; };
/** 置いた部品の、門の上の角の画面の位置（0〜1）と、部品が占める幅 */
const look = () => p.evaluate(() => {
	const { view, ops } = window.jsim, box = view.canvas.getBoundingClientRect(); view.fit();
	const at = ops.visibleObjects().flatMap(e => { const q = e.getPosition(), z = e.getSize(), h = z.z + (e.getName().startsWith("ソース") ? 1.13 : 0.5); return [-1, 1].flatMap(x => [-1, 1].flatMap(y => [0, h].map(t => [q.x + x * z.x / 2, q.y + y * z.y / 2, t]))); });
	view.renderer.draw && view.rebuild();
	return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => { const s = at.map(a => view.renderer.project(a)); done({ x: s.map(v => v[0] / box.width), y: s.map(v => v[1] / box.height) }); })));
});
const inside = (n, { x, y }) => ok(`${n}: 全部が画面の中`, Math.min(...x) >= 0 && Math.max(...x) <= 1 && Math.min(...y) >= 0 && Math.max(...y) <= 1, JSON.stringify([Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)].map(v => +v.toFixed(2))));
for (const name of ["ソース", "プロセッサ"]) {
	await p.reload(); await p.waitForFunction(() => window.jsim?.view); await p.waitForTimeout(500);
	await p.locator(`.lib-item:has(span:text-is("${name}"))`).dragTo(p.locator("#view"), { targetPosition: { x: 400, y: 300 } }); await p.waitForTimeout(300);
	const r = await look(); inside(`${name} 1 つ`, r); ok(`${name} 1 つ: 寄りすぎない`, Math.max(...r.x) - Math.min(...r.x) < 0.5, String(Math.max(...r.x) - Math.min(...r.x)));
	if (process.argv[3] && name === "ソース") { await p.waitForTimeout(1500); await p.screenshot({ path: process.argv[3] }); }
}
await p.goto((process.argv[2] ?? URL_DEV) + "?sample=warehouse"); await p.waitForTimeout(1500); inside("倉庫の見本", await look());
await b.close(); console.log(ng === 0 ? "すべて OK" : `NG ${ng} 件`); process.exit(ng === 0 ? 0 : 1);
