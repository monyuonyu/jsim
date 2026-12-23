/*
 * 報告書を作る: 今のモデルの写しを、始めから終わりまで裏（Web Worker）で流す。画面のモデルには触らない。
 * Worker が使えない所では、画面と同じスレッドで流す。
 */
import { CATALOG } from "../catalog.ts";
import { Engine } from "../engine.ts";
import { getLang, t } from "../i18n.ts";
import { ModelOps } from "../model.ts";
import { span, why } from "./flow.ts";
import { reportHtml } from "./html.ts";

export interface Order {
	/** モデルの中身（取り込んだ形も入った、保存する時と同じ文字列） */
	text: string;
	title: string;
	/** 3D の絵（data: の文字列） */
	picture: string | null;
	/** 流す長さ。null ならモデルの設定、それも無ければ 8 時間 */
	hours: number | null;
}
export interface Made { html: string; hours: number }

export function makeReport(o: Order, tell: (done: number) => void): Made {
	const engine = new Engine(), ops = new ModelOps(engine), m = { engine, ops };
	engine.newModel(ops.assets.take(o.text), "report.cfg");
	if (engine.warning !== null) throw new Error(engine.warning);
	const s = span(m, o.hours, null), label = (id: string) => t(CATALOG.find(d => d.id === id)?.label ?? id);
	return { html: reportHtml({ title: o.title, made: new Date(), span: s, ...why(m, s, tell), picture: o.picture, label }), hours: s.hours };
}

export type Reply = { done: number } | { made: Made } | { error: string };

/** 裏で作る。stop() を呼ぶと、途中でやめて null を返す */
export function orderReport(o: Order, tell: (done: number) => void): { result: Promise<Made | null>; stop(): void } {
	let stop = () => {};
	const result = new Promise<Made | null>((ok, ng) => {
		const here = () => setTimeout(() => { try { ok(makeReport(o, tell)); } catch (ex) { ng(ex); } });
		let w: Worker;
		try { w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: getLang() }); }
		catch { here(); return; }
		let heard = false;
		stop = () => { w.terminate(); ok(null); };
		w.onmessage = (ev: MessageEvent<Reply>) => {
			heard = true;
			const r = ev.data;
			if ("done" in r) { tell(r.done); return; }
			w.terminate();
			if ("made" in r) ok(r.made); else ng(new Error(r.error));
		};
		// 起動もできなかった時だけ、画面の側で流す
		w.onerror = ev => { w.terminate(); if (heard) ng(new Error(ev.message)); else here(); };
		w.postMessage(o);
	});
	return { result, stop: () => stop() };
}
