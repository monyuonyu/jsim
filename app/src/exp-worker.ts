/* 実験を裏で流す Web Worker。設計（ExpSpec）を 1 回受け取り、あとは仕事（Job）を受けるたびに 1 回流して返す */
import { installVfs, putUserFile } from "./vfs.ts";
import { speak } from "./messages.ts";
import { ExpRunner, type ExpSpec, type Job } from "./exp-core.ts";

installVfs();
speak(self.name);
let runner: ExpRunner | null = null;
self.onmessage = (ev: MessageEvent<{ spec?: ExpSpec; job?: Job }>) => {
	if (ev.data.spec)
		runner = new ExpRunner(ev.data.spec, (sm, cfg) => { putUserFile("/model/experiment.cfg", cfg); sm.configure("/model/experiment.cfg"); });
	if (ev.data.job)
		(self as unknown as Worker).postMessage(runner!.run(ev.data.job));
};
