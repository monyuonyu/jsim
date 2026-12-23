// Electron の試験の起動役。試験が途中で止められても、開いた窓を必ず閉じる
import { _electron } from "playwright-core";

const running = new Set();
const killAll = () => { for (const p of running) p.kill("SIGKILL"); };
process.on("exit", killAll);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));

/** GPU の無い機械でも動くように、ソフトウェアで描かせる。more は、アプリに渡す引数（開くモデルなど） */
export async function launchElectron(more = []) {
	const app = await _electron.launch({
		args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox", ".", ...more],
		env: { ...process.env, ELECTRON_DISABLE_SANDBOX: "1" },
	});
	const child = app.process();
	running.add(child);
	child.once("exit", () => running.delete(child));
	return app;
}
