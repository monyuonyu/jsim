/*
 * 3D のファイルを読む（ふつうは worker.ts の中で動く）。STEP・IGES・BREP は、OpenCascade（FreeCAD と同じ形の計算の部品）を
 * WebAssembly にした occt-import-js で三角形にする。7.6 MB あるので、使う時に初めて読み込む。
 */
import occtFactory from "occt-import-js";
import wasmUrl from "occt-import-js/dist/occt-import-js.wasm?url";
import { convert, encode, pack, triangles, type RawMesh, type Shape3D } from "./mesh.ts";
import { readGltf, readObj, readStl } from "./formats.ts";
import { readCad, type Occt } from "./occt.ts";
import { shrinkPictures } from "./pictures.ts";

export type Kind = "step" | "iges" | "brep" | "stl" | "obj" | "gltf";
export type Request = { kind: Kind; data: ArrayBuffer; mtl?: string } | { scale: number; upY: boolean };
export type Reply = { size: [number, number, number]; triangles: number; notes: string[] } | { shape: Shape3D; text: string } | { error: string };

let raw: RawMesh[] = [];

/** 1 回目: ファイルを読んで、大きさを答える。2 回目: 単位と向きを決めて、形を返す */
export async function handle(q: Request): Promise<Reply> {
	try {
		let notes: string[] = [];
		if (!("kind" in q)) {
			const shape = pack(raw.map(m => convert(m, q.scale, q.upY)));
			return { shape, text: await encode(shape) };
		}
		if (q.kind === "stl") raw = readStl(q.data);
		else if (q.kind === "obj") raw = readObj(new TextDecoder().decode(q.data), q.mtl);
		else if (q.kind === "gltf") {
			const r = await readGltf(q.data);
			notes = r.notes;
			raw = await shrinkPictures(r.meshes, notes);
		}
		else raw = readCad(await (occtFactory as unknown as (o: object) => Promise<Occt>)({ locateFile: () => wasmUrl }), q.kind, new Uint8Array(q.data));
		const s = pack(raw);
		return { size: s.size, triangles: triangles(s), notes };
	}
	catch (ex) { return { error: ex instanceof Error ? ex.message : String(ex) }; }
}
