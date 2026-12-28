// 「jsim open モデル.cfg」と同じ起こし方で、そのモデルが開いているか（Electron）
// 使い方: npx vite build && xvfb-run -a node tools/open-test.mjs [モデル.cfg] [絵.png]
import { launchElectron } from "./electron.mjs";
import { resolve } from "node:path";

const model = resolve(process.argv[2] ?? "test/models/m1.cfg");
const app = await launchElectron([model]);
const w = await app.firstWindow();
await w.waitForTimeout(4000);
const r = await w.evaluate(() => ({ title: document.title, names: window.jsim.ops.visibleObjects().map(e => e.getName()) }));
console.log(JSON.stringify(r));
if (process.argv[3]) {
	await w.evaluate(() => { const o = window.jsim, e = o.ops.find("プロセッサ1"); if (e) o.view.setSelection([e]); });
	await w.waitForTimeout(800);
	await w.screenshot({ path: process.argv[3] });
}
app.process().kill("SIGKILL");
const good = r.names.length > 0;
console.log(good ? "  OK  渡したモデルが開く" : "  NG  渡したモデルが開かない");
process.exit(good ? 0 : 1);
