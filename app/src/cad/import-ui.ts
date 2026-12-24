/* 「3D データの取り込み」の窓。裏の Worker で読み、単位と上の向きを確かめてから置く */
import { getLang, t } from "../i18n.ts";
import type { Shape3D } from "./mesh.ts";
import { developPictures } from "./pictures.ts";
import type { Kind, Reply, Request } from "./read.ts";

const EXT: Record<string, Kind> = { step: "step", stp: "step", iges: "iges", igs: "iges", brep: "brep", brp: "brep", stl: "stl", obj: "obj", glb: "gltf", gltf: "gltf" };
export const ACCEPT = Object.keys(EXT).map(e => "." + e).join(",") + ",.mtl";
const ext = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
export const canImport = (name: string): boolean => ext(name) in EXT;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const size = (v: number) => (v >= 1 ? v.toFixed(2) : v.toPrecision(3)) + " m";

export interface Imported { name: string; shape: Shape3D; text: string; onto: boolean }

/** target: 選んでいる部品の名前（あれば「その部品の見た目にする」も選べる）。やめたら null */
export function importDialog(files: File[], target: string | null, msg: (s: string) => void): Promise<Imported | null> {
	const file = files.find(f => canImport(f.name));
	if (file === undefined) { msg(t("Choose a STEP, IGES, BREP, STL, OBJ or glTF file.")); return Promise.resolve(null); }
	const kind = EXT[ext(file.name)], cad = kind === "step" || kind === "iges" || kind === "brep";
	return new Promise(done => {
		const back = el("div", "ai-modal-back"), box = el("div", "ai-modal"), info = el("p", "imp-info", t("Reading {0}...", file.name));
		// Worker が使えない所では、画面と同じスレッドで読む（その間、画面は止まる）
		let worker: Worker | null = null, last: Request | null = null;
		const here = async (q: Request) => { const { handle } = await import("./read.ts"); got(await handle(q)); };
		const post = (q: Request) => { last = q; if (worker !== null) worker.postMessage(q); else void here(q).catch(ex => fail(String(ex))); };
		try { worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: getLang() }); } catch { /* 下の here を使う */ }
		const close = (r: Imported | null) => { worker?.terminate(); back.remove(); done(r); };
		const row = el("div", "ai-buttons"), cancel = el("button", "", t("Cancel")), place = el("button", "primary", t("Place in the model")), onto = el("button", "", target === null ? "" : t("Use as the look of {0}", target));
		cancel.onclick = () => close(null);
		place.disabled = onto.disabled = true;
		onto.hidden = target === null;
		const unit = el("select"), up = el("select");
		for (const [n, k] of [["mm", 0.001], ["cm", 0.01], ["m", 1], ["inch", 0.0254]] as [string, number][]) unit.append(new Option(n, String(k)));
		up.append(new Option(t("Z is up"), "z"), new Option(t("Y is up"), "y"));
		unit.value = kind === "gltf" || cad ? "1" : "0.001";
		up.value = kind === "gltf" || kind === "obj" ? "y" : "z";
		const opts = el("div", "imp-opts"), f1 = el("label", "exp-field", t("Unit of the file")), f2 = el("label", "exp-field", t("Upward direction"));
		f1.append(unit);
		f1.hidden = cad;  // STEP・IGES はファイルに単位が書いてある
		f2.append(up);
		opts.append(f1, f2);
		opts.hidden = true;
		row.append(el("span", "ai-spacer"), cancel, onto, place);
		box.append(el("div", "ai-modal-title", t("Import 3D Data")), info, opts, row);
		back.append(box);
		document.body.append(back);

		let raw: [number, number, number] | null = null, tri = 0, notes: string[] = [], wantOnto = false;
		const show = () => {
			if (raw === null) return;
			const k = Number(unit.value), s = (up.value === "y" ? [raw[0], raw[2], raw[1]] : raw).map(v => v * k), m = Math.max(...s);
			info.textContent = t("{0}: {1} × {2} × {3} (width × depth × height), {4} triangles", file.name, size(s[0]), size(s[1]), size(s[2]), tri.toLocaleString());
			if (m > 200 || m < 0.01) info.append(el("div", "exp-warn", t("The size looks wrong. Check the unit.")));
			for (const n of notes) info.append(el("div", "exp-warn", n));
			if (tri > 400000) info.append(el("div", "exp-warn", t("This shape is heavy. The view may become slow.")));
		};
		unit.onchange = up.onchange = show;
		const go = (o: boolean) => {
			wantOnto = o;
			place.disabled = onto.disabled = true;
			post({ scale: Number(unit.value), upY: up.value === "y" });
		};
		place.onclick = () => go(false);
		onto.onclick = () => go(true);
		const fail = (e: string) => { msg(t("Could not read {0}: {1}", file.name, e)); close(null); };
		const got = (r: Reply) => {
			if ("error" in r) return fail(r.error);
			if ("shape" in r) {
				const done = () => close({ name: file.name, shape: r.shape, text: r.text, onto: wantOnto });
				return void developPictures(r.shape).then(done, ex => fail(ex instanceof Error ? ex.message : String(ex)));
			}
			raw = r.size;
			tri = r.triangles;
			notes = r.notes;
			if (!cad && kind !== "gltf" && Math.max(...raw) < 20) unit.value = "1";  // mm にしては小さすぎる
			opts.hidden = false;
			place.disabled = onto.disabled = false;
			show();
		};
		if (worker !== null) {
			worker.onmessage = (ev: MessageEvent<Reply>) => got(ev.data);
			worker.onerror = () => { worker?.terminate(); worker = null; if (last !== null) void here(last).catch(ex => fail(String(ex))); };
		}
		void Promise.all([file.arrayBuffer(), files.find(f => ext(f.name) === "mtl")?.text() ?? ""]).then(([data, mtl]) => post({ kind, data, mtl }), ex => fail(String(ex)));
	});
}
