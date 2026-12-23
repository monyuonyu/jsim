/* 報告書を裏で作る Web Worker。注文（Order）を 1 つ受け取り、進みと、できた物を返す */
import { makeReport, type Order, type Reply } from "./make.ts";

const say = (r: Reply) => (self as unknown as Worker).postMessage(r);
self.onmessage = (ev: MessageEvent<Order>) => {
	let last = 0;
	try {
		say({ made: makeReport(ev.data, done => { if (performance.now() - last > 100) { last = performance.now(); say({ done }); } }) });
	}
	catch (ex) { say({ error: ex instanceof Error ? ex.message : String(ex) }); }
};
