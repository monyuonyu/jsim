// コマンドの jsim render から起こされた時: 窓を出さずに画面を開き、頼まれた絵を撮って終わる
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const FLAG = "--jsim-render=";

/** 頼まれた事を書いたファイル（cli/render.ts の Job）。普通の起動なら undefined */
const jobFile = process.argv.find(a => a.startsWith(FLAG))?.slice(FLAG.length);

/** 答えは頼みの隣の answer.json に。model = モデルの誤り、file = 書けなかったファイル、broken = 描けなかった訳（よければ、どれも null） */
async function renderJob() {
	const answer = { model: null, file: null, broken: null };
	try { await draw(JSON.parse(fs.readFileSync(jobFile, "utf8")), answer); }
	catch (ex) { answer.broken = String(ex?.message ?? ex); }
	fs.writeFileSync(path.join(path.dirname(jobFile), "answer.json"), JSON.stringify(answer));
	app.exit(0);
}

async function draw(job, answer) {
	const win = new BrowserWindow({
		show: false, useContentSize: true, width: 100, height: 100, enableLargerThanScreen: true,
		webPreferences: { offscreen: { deviceScaleFactor: 1 }, contextIsolation: true, sandbox: true, backgroundThrottling: false },
	});
	win.setContentSize(...job.size);  // 作る時に決めると、画面の無いサーバーでは 1×1 に縮められる
	const run = js => win.webContents.executeJavaScript(js);
	/** want に合う絵が届くまで待つ。窓を出さない時の絵は、描き直すたびに paint で届く */
	const painted = want => new Promise((ok, ng) => {
		let seen = 0;
		const done = (f, v) => { clearTimeout(late); clearInterval(again); win.webContents.off("paint", got); f(v); };
		const got = (_ev, _dirty, img) => {
			const { width, height } = img.getSize();
			seen++;
			if (width === job.size[0] && height === job.size[1] && want(img.toBitmap())) done(ok, img);
		};
		const late = setTimeout(() => done(ng, new Error(`描き終わった絵が届かない（届いた絵 ${seen} 枚）`)), 60000);
		const again = setInterval(() => win.webContents.invalidate(), 200);
		win.webContents.on("paint", got);
		win.webContents.invalidate();
	});
	// 遅い PC では、前の画面の絵が後から届く。左上の隅に印を付け、印のある絵の後の、印の無い絵を使う
	const marked = b => b[0] > 250 && b[1] < 5 && b[2] > 250;
	const shoot = async () => {
		await run(`{ const d = document.createElement("div"); d.id = "shot-mark"; d.style.cssText = "position:fixed;left:0;top:0;width:4px;height:4px;background:#f0f;z-index:99999"; document.body.append(d); } 0`);
		await painted(marked);
		await run(`document.getElementById("shot-mark").remove()`);
		return painted(b => !marked(b));
	};
	await win.loadURL("app://jsim/index.html");
	for (let i = 0; i < 400 && !await run("window.jsim !== undefined"); i++) await new Promise(ok => setTimeout(ok, 50));
	await win.webContents.insertCSS(job.css);
	answer.model = await run(job.load);
	for (const s of answer.model === null ? job.shots : []) {
		await run(s.js);
		const img = await shoot();
		try { fs.writeFileSync(s.out, img.toPNG()); }
		catch (ex) { answer.file = `${s.out} に書けない（${ex.message}）`; break; }
	}
}

module.exports = { jobFile, renderJob };
