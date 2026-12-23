// 3D の画面の速さを測る: node tools/speed.mjs [URL] [幅 高さ] [出力.png]
// 見本のモデルを動かし、まわりを回りながら 8 秒描く。コマの数と、GPU の時間（ミリ秒、まん中の値）を出す
import { launch, URL_DEV } from "./browser.mjs";
const [url = URL_DEV + "?sample", w = "1920", h = "1080", out] = process.argv.slice(2);
const b = await launch();
const p = await b.newPage({ viewport: { width: +w, height: +h } });
p.on("pageerror", e => console.log("[頁の誤り]", e.message));
await p.goto(url);
await p.waitForTimeout(4000);
const r = await p.evaluate(async () => {
	const { view } = window.jsim, { renderer } = view, { gl } = renderer;
	[...document.querySelectorAll("button")].find(x => /^(実行|Run)$/.test(x.textContent.trim()))?.click();
	const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2"), draw = renderer.draw.bind(renderer), waiting = [], took = [];
	const own = renderer.quality?.grow !== "auto";   // 自動の時は、エンジンが測った値を読む
	let frames = 0;
	renderer.draw = (...a) => {
		frames++;
		if (!own || !timer) return draw(...a);
		const q = gl.createQuery();
		gl.beginQuery(timer.TIME_ELAPSED_EXT, q); draw(...a); gl.endQuery(timer.TIME_ELAPSED_EXT);
		waiting.push(q);
		while (waiting.length && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) took.push(gl.getQueryParameter(waiting.shift(), gl.QUERY_RESULT) / 1e6);
	};
	const t0 = performance.now();
	await new Promise(done => requestAnimationFrame(function turn() { view.theta += 0.004; performance.now() - t0 < 8000 ? requestAnimationFrame(turn) : done(); }));
	const fps = frames / (performance.now() - t0) * 1000, moving = frames;
	await new Promise(done => setTimeout(done, 3000));
	const still = frames;
	await new Promise(done => setTimeout(done, 1000));
	return { コマ毎秒: +fps.toFixed(1), GPUミリ秒: +(own ? took.sort((a, b) => a - b)[took.length >> 1] ?? 0 : renderer.stats.gpu).toFixed(1), 段: view.level, 細かさ: renderer.stats.grow, 止めてから描いたコマ: still - moving, 休んでいる: frames === still };
});
console.log(JSON.stringify(r));
if (out) await p.screenshot({ path: out });
await b.close();
