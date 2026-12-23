/* 3D の絵を撮る。画面（dist/app）を、窓を出さずに開いて描かせる */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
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

/* 画面の中で動かす物。文字列にして渡すので、外の変数は使えない */
const load = async ({ text, at }: { text: string; at: number | null }) => {
	const j = (window as any).jsim;
	if (!j.loadText(text, "model.cfg", null)) return "画面で開けなかった";
	for (let i = 0; i < 100 && j.ops.usedShapes().some((n: string) => j.ops.assets.get(n) === null); i++) await new Promise(ok => setTimeout(ok, 50));
	return at === null ? null : j.engine.runFor(at * 3600);
};
const look = async ({ to }: { to: [number, number] | null }) => {
	const v = (window as any).jsim.view;
	if (to === null) v.walk(true);
	else { v.fit(); [v.theta, v.phi] = to; v.fit(); [v.theta, v.phi] = to; }
	// 清書が終わって休むまで待つ
	await new Promise(ok => setTimeout(ok, 100));
	for (let i = 0; i < 200 && !v.idle; i++) await new Promise(ok => setTimeout(ok, 50));
};

export interface Shot { view: string; out: string }
/** 画面にさせる事。css を足し、load の答えが null（よし）なら、shots を順に撮る */
interface Job { size: [number, number]; css: string; load: string; shots: { js: string; out: string }[] }

export async function render(m: Model, app: string, o: { shots: Shot[]; at: number | null; size: [number, number]; labels: boolean }): Promise<void> {
	for (const s of o.shots) if (!(s.view in VIEWS) && s.view !== "walk") throw new UsageError(`視点「${s.view}」は無い。使えるのは ${Object.keys(VIEWS).join("・")}・walk`);
	const job: Job = {
		size: o.size,
		css: `#view { position: fixed !important; inset: 0 !important; z-index: 9999; width: 100vw !important; height: 100vh !important; } ${o.labels ? "" : ".labels { display: none }"}`,
		load: `(${load})(${JSON.stringify({ text: textOf(m), at: o.at })})`,
		shots: o.shots.map(s => ({ js: `(${look})(${JSON.stringify({ to: s.view === "walk" ? null : VIEWS[s.view] })})`, out: resolve(s.out) })),
	};
	await (process.versions.electron !== undefined ? inApp(job) : inBrowser(job, app));
}

/** Linux で、窓を出さずに 3D を描く時の頼み方。GPU があれば使い、無ければソフトウェアで（JSIM_SOFT_GL=1 でいつもソフトウェア） */
const gpu = () => existsSync("/dev/dri/renderD128") && process.env.JSIM_SOFT_GL !== "1";
const glArgs = () => (process.platform !== "linux" ? [] : gpu() ? ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]);

/** 入れたアプリのコマンドとして動いている時: アプリ自身に、窓を出さずに描かせる */
async function inApp(job: Job): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "jsim-render-")), file = join(dir, "job.json"), answer = join(dir, "answer.json");
	try {
		writeFileSync(file, JSON.stringify(job));
		const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
		// Linux は、画面の無いサーバーでも同じに描けるよう、いつも画面なしで。開くのは同梱の画面だけなので、入れ方しだいで使えない保護（sandbox）は外す
		const headless = process.platform === "linux" ? ["--ozone-platform=headless", "--no-sandbox", ...glArgs()] : [];
		const code = await new Promise<number | null>((ok, ng) => spawn(process.execPath, [...headless, `--jsim-render=${file}`], { env, stdio: "ignore" }).on("error", ng).on("exit", ok));
		if (!existsSync(answer)) throw new RunError(`絵を描く画面が動かなかった（終了コード ${code}）`);
		const { model, file: bad, broken } = JSON.parse(readFileSync(answer, "utf8")) as { model: string | null; file: string | null; broken: string | null };
		if (broken !== null) throw new RunError(`絵を描けなかった: ${broken}`);
		if (model !== null) throw new RunError(model);
		if (bad !== null) throw new FileError(bad);
	}
	finally { rmSync(dir, { recursive: true, force: true }); }
}

/** 元のファイルから使う時: パソコンにあるブラウザに、窓を出さずに描かせる */
async function inBrowser(job: Job, app: string): Promise<void> {
	const server = createServer((q, r) => {
		const path = normalize(decodeURIComponent(new URL(q.url ?? "/", "http://x").pathname)).replace(/^[/\\]+/, "") || "index.html";
		if (path.startsWith("..")) { r.writeHead(403).end(); return; }
		readFile(join(app, path)).then(d => r.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(d), () => r.writeHead(404).end());
	});
	await new Promise<void>(ok => server.listen(0, "127.0.0.1", ok));
	const { chromium } = await import("playwright-core");
	const args = [...(process.platform !== "linux" || gpu() ? ["--headless=new"] : []), ...glArgs()];
	const b = await chromium.launch({ executablePath: chrome(), args });
	try {
		const page = await b.newPage({ viewport: { width: job.size[0], height: job.size[1] }, locale: "ja-JP" });
		await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/index.html`);
		await page.waitForFunction("window.jsim !== undefined");
		await page.addStyleTag({ content: job.css });
		const err = await page.evaluate(job.load) as string | null;
		if (err !== null) throw new RunError(err);
		for (const s of job.shots) {
			await page.evaluate(s.js);
			try { await page.locator("#view").screenshot({ path: s.out }); }
			catch (ex) { throw new FileError(`${s.out} に書けない（${(ex as Error).message.split("\n")[0]}）`); }
		}
	}
	finally { await b.close(); server.close(); }
}
