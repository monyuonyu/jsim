/* 3D の絵を撮る。画面（dist/app）を見えないブラウザで開いて描かせる */
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { extname, join, normalize } from "node:path";
import { FileError, textOf, type Model } from "./model.ts";
import { RunError } from "./run.ts";
import { UsageError } from "./text.ts";

export const VIEWS: Record<string, [number, number]> = {   // 横の角度、真上からの角度（ラジアン）
	iso: [0.6, 0.95], front: [0, 1.35], back: [Math.PI, 1.35], left: [-Math.PI / 2, 1.35], right: [Math.PI / 2, 1.35], top: [0, 0.02],
};

function chrome(): string {
	const own = process.env.JSIM_CHROME, cache = join(homedir(), ".cache/ms-playwright");
	const kept = existsSync(cache) ? readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))).map(n => join(cache, n, "chrome-linux64/chrome")) : [];
	const win = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(x => x !== undefined).flatMap(d => [join(d, "Google/Chrome/Application/chrome.exe"), join(d, "Microsoft/Edge/Application/msedge.exe")]);
	const mac = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
	const found = [...(own ? [own] : []), ...kept, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", ...win, ...mac].find(existsSync);
	if (found === undefined) throw new FileError("絵を描くブラウザ（Chrome・Edge・Chromium）が見つからない。環境変数 JSIM_CHROME で場所を指せる");
	return found;
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json" };

export interface Shot { view: string; out: string }
export async function render(m: Model, app: string, o: { shots: Shot[]; at: number | null; size: [number, number]; labels: boolean }): Promise<void> {
	for (const s of o.shots) if (!(s.view in VIEWS) && s.view !== "walk") throw new UsageError(`視点「${s.view}」は無い。使えるのは ${Object.keys(VIEWS).join("・")}・walk`);
	const server = createServer((q, r) => {
		const path = normalize(decodeURIComponent(new URL(q.url ?? "/", "http://x").pathname)).replace(/^[/\\]+/, "") || "index.html";
		if (path.startsWith("..")) { r.writeHead(403).end(); return; }
		readFile(join(app, path)).then(d => r.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(d), () => r.writeHead(404).end());
	});
	await new Promise<void>(ok => server.listen(0, "127.0.0.1", ok));
	const { chromium } = await import("playwright-core");
	const gpu = existsSync("/dev/dri/renderD128") && process.env.JSIM_SOFT_GL !== "1";
	const args = process.platform !== "linux" ? ["--headless=new"] : gpu ? ["--headless=new", "--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
	const b = await chromium.launch({ executablePath: chrome(), args });
	try {
		const page = await b.newPage({ viewport: { width: o.size[0], height: o.size[1] }, locale: "ja-JP" });
		await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/index.html`);
		await page.waitForFunction("window.jsim !== undefined");
		await page.addStyleTag({ content: `#view { position: fixed !important; inset: 0 !important; z-index: 9999; width: 100vw !important; height: 100vh !important; } ${o.labels ? "" : ".labels { display: none }"}` });
		const err = await page.evaluate(async ({ text, at }) => {
			const j = (window as any).jsim;
			if (!j.loadText(text, "model.cfg", null)) return "画面で開けなかった";
			for (let i = 0; i < 100 && j.ops.usedShapes().some((n: string) => j.ops.assets.get(n) === null); i++) await new Promise(ok => setTimeout(ok, 50));
			return at === null ? null : j.engine.runFor(at * 3600);
		}, { text: textOf(m), at: o.at });
		if (err !== null) throw new RunError(err);
		for (const s of o.shots) {
			await page.evaluate(async ({ to }) => {
				const v = (window as any).jsim.view;
				if (to === null) v.walk(true);
				else { v.fit(); [v.theta, v.phi] = to; v.fit(); [v.theta, v.phi] = to; }
				// 清書が終わって休むまで待つ
				await new Promise(ok => setTimeout(ok, 100));
				for (let i = 0; i < 200 && !v.idle; i++) await new Promise(ok => setTimeout(ok, 50));
			}, { to: s.view === "walk" ? null : VIEWS[s.view] });
			try { await page.locator("#view").screenshot({ path: s.out }); }
			catch (ex) { throw new FileError(`${s.out} に書けない（${(ex as Error).message.split("\n")[0]}）`); }
		}
	}
	finally { await b.close(); server.close(); }
}
