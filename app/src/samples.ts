/* 見本のモデル。画面の「見本を開く」と、コマンドの jsim new が使う */
import type { Entity } from "../../src/jaamsim/internal.ts";
import { t } from "./i18n.ts";
import type { ModelOps } from "./model.ts";

/** ソース → キュー → プロセッサ 2 台 → コンベヤ → シンク */
export function basicLine(ops: ModelOps): void {
	const { engine } = ops;
	const src = ops.place("source", -5.8, 0);
	const q = ops.place("queue", -4.3, 0);
	engine.setInput(q, "Size", "1.8 4.8 0.1 m");
	const p1 = ops.place("processor", -2.6, 1.4);
	const p2 = ops.place("processor", -2.6, -1.4);
	const conv = ops.place("conveyor", 1.5, 0);
	const sink = ops.place("sink", 4.6, 0);
	ops.setTime(src, "InterArrivalTime", { kind: "exp", params: [6], unit: "s" });
	ops.setTime(p1, "ServiceTime", { kind: "tri", params: [8, 10, 14], unit: "s" });
	ops.setTime(p2, "ServiceTime", { kind: "tri", params: [8, 10, 14], unit: "s" });
	ops.connect(src, q);
	ops.connect(q, p1);
	ops.connect(q, p2);
	ops.connect(p1, conv);
	ops.connect(p2, conv);
	ops.connect(conv, sink);
}

/** 倉庫: 入荷 2 口 → 仮置き → 検品 3 台 → 曲がったコンベヤ → 梱包 2 台 → 出荷 2 口 */
export function warehouse(ops: ModelOps): void {
	const { engine } = ops;
	const at = (id: string, name: string, x: number, y: number) => { const e = ops.place(id, x, y); ops.rename(e, name); return e; };
	const path = (name: string, pts: [number, number][], sec: number) => {
		const e = at("conveyor", name, (pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2);
		engine.setInput(e, "Points", pts.map(p => `{ ${p[0]} ${p[1]} 0.9 m }`).join(" "));
		engine.setInput(e, "TravelTime", `${sec} s`);
		return e;
	};
	const table = (name: string, x: number, y: number, sx: number, sy: number) => { const e = at("queue", name, x, y); engine.setInput(e, "Size", `${sx} ${sy} 0.1 m`); return e; };
	// 部品の端と端がぴったり付くように置く
	const in1 = at("source", t("Inbound") + "1", -15.6, 4.6), in2 = at("source", t("Inbound") + "2", -15.6, -4.6);
	const c1 = path(t("InLine") + "1", [[-15, 4.6], [-9, 4.6], [-9, 2], [-6, 2]], 14), c2 = path(t("InLine") + "2", [[-15, -4.6], [-9, -4.6], [-9, -2], [-6, -2]], 14);
	const buf = table(t("Buffer"), -5.1, 0, 1.8, 7.2);
	const insp = [2.6, 0, -2.6].map((y, i) => at("processor", t("Inspection") + (i + 1), -3.4, y));
	const mains = [path(t("MainLine") + "1", [[-2.6, 2.6], [3, 2.6]], 9), path(t("MainLine") + "2", [[-2.6, 0], [3, 0]], 9), path(t("MainLine") + "3", [[-2.6, -2.6], [3, -2.6]], 9)];
	const wait = table(t("PackBuffer"), 3.9, 0, 1.8, 7.2);
	const packs = [1.8, -1.8].map((y, i) => at("processor", t("Packing") + (i + 1), 5.6, y));
	const o1 = path(t("OutLine") + "1", [[6.4, 1.8], [9, 1.8], [9, 4.6], [14, 4.6]], 14), o2 = path(t("OutLine") + "2", [[6.4, -1.8], [9, -1.8], [9, -4.6], [14, -4.6]], 14);
	const s1 = at("sink", t("Outbound") + "1", 14.6, 4.6), s2 = at("sink", t("Outbound") + "2", 14.6, -4.6);
	for (const s of [in1, in2]) ops.setTime(s, "InterArrivalTime", { kind: "exp", params: [9], unit: "s" });
	for (const p of insp) ops.setTime(p, "ServiceTime", { kind: "tri", params: [8, 12, 18], unit: "s" });
	for (const p of packs) ops.setTime(p, "ServiceTime", { kind: "tri", params: [6, 8, 12], unit: "s" });
	const links: [Entity, Entity][] = [
		[in1, c1], [in2, c2], [c1, buf], [c2, buf], [buf, insp[0]], [buf, insp[1]], [buf, insp[2]],
		[insp[0], mains[0]], [insp[1], mains[1]], [insp[2], mains[2]], [mains[0], wait], [mains[1], wait], [mains[2], wait], [wait, packs[0]], [wait, packs[1]],
		[packs[0], o1], [packs[1], o2], [o1, s1], [o2, s2]];
	for (const [a, b] of links) ops.connect(a, b);
}
