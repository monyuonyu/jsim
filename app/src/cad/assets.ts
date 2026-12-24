/*
 * 取り込んだ 3D の形の置き場。モデルの中では「ColladaModel（形のファイルの名前）」として持ち、部品の DisplayModel で指す
 * （JaamSim と同じつなぎ方）。形そのものは、保存する時に .cfg の終わりへ注釈の行として入れるので、ファイル 1 つで渡せる。
 *   #jsim-3d "名前.obj" 縮めた形…
 * JaamSim は # の行を読み飛ばす。JaamSim で形も出したい時は、同じ名前の .obj を .cfg の隣に置けばよい。
 */
import { putUserFile } from "../vfs.ts";
import { decode, type Shape3D } from "./mesh.ts";
import { developPictures } from "./pictures.ts";

const MARK = "#jsim-3d ";

export class Assets {
	private readonly shapes = new Map<string, Shape3D>();
	private readonly texts = new Map<string, string>();
	/** 後から形がそろった時（ファイルを開いた直後は、縮めた形を戻すのに少しかかる） */
	onReady: () => void = () => {};
	onError: (msg: string) => void = () => {};

	get(name: string): Shape3D | null { return this.shapes.get(name) ?? null; }

	has(name: string): boolean { return this.texts.has(name); }

	/** 形を足して、付けた名前を返す */
	add(base: string, shape: Shape3D, text: string): string {
		const b = base.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 40) || "shape";
		let name = b + ".obj";
		for (let i = 2; this.texts.has(name) && this.texts.get(name) !== text; i++) name = `${b}_${i}.obj`;
		this.shapes.set(name, shape);
		this.texts.set(name, text);
		this.declare(name);
		return name;
	}

	/** ファイルがあることにする（ColladaFile の入力の確かめに要る） */
	private declare(name: string): void { putUserFile("/model/" + name, ""); }

	/** 開いたモデルの文字列から形を取り出し、残り（部品の入力）を返す */
	take(cfg: string): string {
		if (!cfg.includes(MARK)) return cfg;
		const found = new Map<string, string[]>(), rest: string[] = [];
		for (const line of cfg.split("\n")) {
			const m = line.startsWith(MARK) ? line.match(/^#jsim-3d "([^"]+)" (\S+)\s*$/) : null;
			if (m === null) { rest.push(line); continue; }
			const l = found.get(m[1]);
			if (l) l.push(m[2]); else found.set(m[1], [m[2]]);
		}
		for (const [name, parts] of found) {
			const text = parts.join("");
			this.declare(name);
			this.texts.set(name, text);
			this.shapes.delete(name);
			decode(text).then(async s => { await developPictures(s).catch(ex => this.onError(`${name}: ${String(ex)}`)); if (this.texts.get(name) === text) { this.shapes.set(name, s); this.onReady(); } }, ex => this.onError(`${name}: ${String(ex)}`));
		}
		return rest.join("\n");
	}

	/** 保存する文字列（使っている形だけ） */
	block(used: Iterable<string>): string {
		let out = "";
		for (const name of new Set(used)) {
			const text = this.texts.get(name);
			if (text === undefined) continue;
			for (let i = 0; i < text.length; i += 4000) out += `${MARK}"${name}" ${text.slice(i, i + 4000)}\n`;
		}
		return out === "" ? "" : "\n# 3D shapes (jsim)\n" + out;
	}
}
