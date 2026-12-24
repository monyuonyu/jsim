/* 3D のファイルを読んで、モデルに入れる形にする */
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { readGltf, readObj, readStl } from "../app/src/cad/formats.ts";
import { convert, encode, pack, triangles, type RawMesh } from "../app/src/cad/mesh.ts";
import { readCad, type Occt } from "../app/src/cad/occt.ts";
import { FileError, ModelError, type Model } from "./model.ts";
import { hint, UsageError } from "./text.ts";

const KINDS: Record<string, "step" | "iges" | "brep" | "stl" | "obj" | "gltf"> = { ".step": "step", ".stp": "step", ".iges": "iges", ".igs": "iges", ".brep": "brep", ".brp": "brep", ".stl": "stl", ".obj": "obj", ".gltf": "gltf", ".glb": "gltf" };
const UNITS: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 };

export async function importShape(m: Model, file: string, unit: string | null, up: string | null, require: NodeJS.Require): Promise<{ asset: string; size: number[]; triangles: number; notes: string[] }> {
	const kind = KINDS[extname(file).toLowerCase()];
	if (kind === undefined) throw new UsageError(`${extname(file) || "拡張子の無いファイル"} は読めない。読めるのは ${Object.keys(KINDS).join(" ")}`);
	if (unit !== null && !(unit in UNITS)) throw new UsageError(`単位「${unit}」は無い${hint(unit, Object.keys(UNITS))}（mm・cm・m・in）`);
	if (up !== null && up !== "y" && up !== "z") throw new UsageError(`--up は y か z: ${up}`);
	let data: Buffer;
	try { data = readFileSync(file); } catch (ex) { throw new FileError(`${file} が読めない（${(ex as Error).message}）`); }
	const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
	let raw: RawMesh[], notes: string[] = [];
	try {
		if (kind === "stl") raw = readStl(buf);
		else if (kind === "obj") {
			let mtl: string | undefined;
			try { mtl = readFileSync(file.replace(/\.obj$/i, ".mtl"), "utf8"); } catch { /* 色のファイルは無くてもよい */ }
			raw = readObj(data.toString("utf8"), mtl);
		}
		else if (kind === "gltf") ({ meshes: raw, notes } = await readGltf(buf));
		else {
			const make = require("occt-import-js") as (o: object) => Promise<Occt>;
			raw = readCad(await make({ wasmBinary: readFileSync(require.resolve("occt-import-js/dist/occt-import-js.wasm")) }), kind, new Uint8Array(buf));
		}
	}
	catch (ex) { throw new ModelError(`${basename(file)} の形が読めない: ${ex instanceof Error ? ex.message : String(ex)}`); }
	// 中に単位の書いてある形式は m にそろえてある
	const scale = unit !== null ? UNITS[unit] : kind === "stl" || kind === "obj" ? UNITS.mm : 1;
	const shape = pack(raw.map(x => convert(x, scale, up === null ? kind === "gltf" : up === "y")));
	const pictures = [...new Set(raw.flatMap(x => (x.look?.film ? [x.look.film.color, x.look.film.normal, x.look.film.mixed].filter(p => p !== undefined) : [])))].reduce((a, p) => a + p.data.length, 0) / 1e6;
	if (pictures > 4) notes = [...notes, `貼った絵が ${pictures.toFixed(0)} MB あり、.cfg も重くなった。画面の「3D データの取り込み」で入れると、絵を縮めて入れる`];
	if (triangles(shape) === 0) throw new ModelError(`${basename(file)} に、形が 1 つも無い`);
	return { asset: m.ops.assets.add(basename(file), shape, await encode(shape)), size: shape.size, triangles: triangles(shape), notes };
}
