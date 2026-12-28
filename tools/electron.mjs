// Electron の試験の起動役。試験が途中で止められても、開いた窓を必ず閉じる
import { _electron } from "playwright-core";

const running = new Set();
const killAll = () => { for (const p of running) p.kill("SIGKILL"); };
process.on("exit", killAll);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));

/** GPU の無い機械でも動くように、ソフトウェアで描かせる。more は、アプリに渡す引数（開くモデルなど）。exe は配布物の実行ファイル */
export async function launchElectron(more = [], { exe, env: extra = {} } = {}) {
	// 使っている人の画面に窓を出さない。xvfb-run の中か、JSIM_TEST_SCREEN=real と書いた時だけ動く
	const virtual = /xvfb-run/.test(process.env.XAUTHORITY ?? "");
	if (process.platform === "linux" && !virtual && process.env.JSIM_TEST_SCREEN !== "real") {
		console.error('仮想の画面で動かしてください: xvfb-run -a -s "-screen 0 1600x950x24" node ' + process.argv.slice(1).join(" "));
		process.exit(2);
	}
	const env = { ...process.env, ELECTRON_DISABLE_SANDBOX: "1", ...extra };
	if (virtual) { delete env.WAYLAND_DISPLAY; env.XDG_SESSION_TYPE = "x11"; } // 残っていると、本物の画面に出る（Electron は、変数を消すだけでは Wayland を選ぶ）
	const app = await _electron.launch({
		...(exe ? { executablePath: exe } : {}),
		args: [...(virtual ? ["--ozone-platform=x11"] : []), "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox", ...(exe ? [] : ["."]), ...more],
		env,
	});
	const child = app.process();
	running.add(child);
	child.once("exit", () => running.delete(child));
	return app;
}
