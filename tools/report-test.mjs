// 報告書のボタンの試験: node tools/report-test.mjs URL [保存先のフォルダ]
// 見本を開く → 「結果」の画面のボタン → 1 枚の HTML が保存され、中身があり、画面のモデルは変わらない。途中でやめられる
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, URL_DEV } from "./browser.mjs";
const url = process.argv[2] ?? URL_DEV, dir = process.argv[3] ?? mkdtempSync(join(tmpdir(), "jsim-report-"));
let ng = 0;
const ok = (name, cond) => { console.log((cond ? "  OK  " : "  NG  ") + name); if (!cond) ng++; };
const b = await launch();
for (const [lang, inside] of [["ja", /分かったこと.*出口に着いた数の動き/s], ["en", /What we found.*Items per hour/s]]) {
	const p = await b.newPage({ viewport: { width: 1600, height: 900 }, acceptDownloads: true });
	p.on("pageerror", e => ok(`画面の誤り: ${e.message}`, false));
	await p.goto(`${url}?lang=${lang}`);
	await p.waitForFunction("window.jsim !== undefined");
	await p.locator("#tab-dash").click();
	await p.locator("#report-btn").click();
	ok(`${lang}: 部品が無い時は、先に置くよう知らせる`, await p.locator("#toast.show").isVisible());
	await p.locator("#tab-model").click();
	await p.locator(".start-row button").nth(1).click();
	await p.waitForTimeout(1000);
	const text = () => p.evaluate(() => window.jsim.engine.saveText()), before = await text();
	await p.locator("#tab-dash").click();
	await p.screenshot({ path: join(dir, `dash-${lang}.png`) });
	const [d] = await Promise.all([p.waitForEvent("download"), p.locator("#report-btn").click()]), out = join(dir, `report-${lang}.html`);
	await d.saveAs(out);
	const html = readFileSync(out, "utf8");
	ok(`${lang}: 保存の名前 ${d.suggestedFilename()}`, /\.html$/.test(d.suggestedFilename()));
	ok(`${lang}: 中身がある`, inside.test(html) && html.includes("data:image/jpeg") && !/undefined|NaN|\{\d\}/.test(html.replace(/data:image[^"]*/, "")));
	if (lang === "en") ok("en: 日本語が混ざらない（部品の名前のほか）", !/[ぁ-ん]/.test(html));
	ok(`${lang}: 画面のモデルはそのまま`, await text() === before && await p.evaluate(() => window.jsim.engine.state) === "idle");
	// 絵の明るさのばらつき（真っ黒・真っ白なら 0 に近い）
	const spread = await p.evaluate(async src => {
		const i = new Image(); i.src = src; await i.decode();
		const c = document.createElement("canvas"); c.width = 160; c.height = 90;
		const g = c.getContext("2d"); g.drawImage(i, 0, 0, 160, 90);
		const d = [...g.getImageData(0, 0, 160, 90).data].filter((_, k) => k % 4 === 1), m = d.reduce((a, x) => a + x, 0) / d.length;
		return Math.sqrt(d.reduce((a, x) => a + (x - m) ** 2, 0) / d.length);
	}, /<img src="([^"]+)"/.exec(html)[1]);
	ok(`${lang}: 3D の絵が写っている（ばらつき ${spread.toFixed(0)}）`, spread > 10);
	const q = await b.newPage({ viewport: { width: 1200, height: 900 } });
	q.on("pageerror", e => ok(`報告書の誤り: ${e.message}`, false));
	await q.goto("file://" + out);
	await q.screenshot({ path: join(dir, `report-${lang}.png`), fullPage: true });
	await q.close();
	// 長い計算を、途中でやめる
	await p.evaluate(() => { window.jsim.engine.stopTime = 3600 * 100000; });
	await p.locator("#report-btn").click();
	await p.waitForTimeout(1500);
	const label = await p.locator("#report-btn").textContent();
	await p.screenshot({ path: join(dir, `busy-${lang}.png`) });
	await p.locator("#report-btn").click();
	await p.waitForTimeout(200);
	ok(`${lang}: 途中（${label}）でやめられる`, /%/.test(label) && !/%/.test(await p.locator("#report-btn").textContent()));
	await p.close();
}
await b.close();
console.log(ng === 0 ? "全部 OK" : `${ng} 件 NG`);
process.exit(ng === 0 ? 0 : 1);
