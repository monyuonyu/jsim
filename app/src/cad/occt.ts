/* OpenCascade（occt-import-js）の答えを、こちらの形に直す */
import { rgb, type RawMesh } from "./mesh.ts";

export interface OcctResult {
	success: boolean;
	meshes: { color?: number[]; brep_faces?: { first: number; last: number; color: number[] | null }[]; attributes: { position: { array: number[] }; normal?: { array: number[] } }; index: { array: number[] } }[];
}
export interface Occt { ReadStepFile(d: Uint8Array, p: object | null): OcctResult; ReadIgesFile(d: Uint8Array, p: object | null): OcctResult; ReadBrepFile(d: Uint8Array, p: object | null): OcctResult }

/** STEP・IGES の単位は m にそろえる。BREP には単位が無いので、mm とみなす */
export function readCad(o: Occt, kind: "step" | "iges" | "brep", data: Uint8Array): RawMesh[] {
	const p = { linearUnit: "meter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.5 };
	const r = kind === "step" ? o.ReadStepFile(data, p) : kind === "iges" ? o.ReadIgesFile(data, p) : o.ReadBrepFile(data, p);
	if (!r.success) throw new Error("the file could not be read");
	const out: RawMesh[] = [];
	for (const m of r.meshes) {
		const base = rgb(m.color), idx = m.index.array, pos = kind === "brep" ? m.attributes.position.array.map(v => v / 1000) : m.attributes.position.array;
		const byColor = new Map<string, number[]>();
		// 面ごとの色があれば、色で分ける
		for (const f of m.brep_faces ?? []) {
			const c = f.color ? rgb(f.color) : base;
			let l = byColor.get(c);
			if (l === undefined) byColor.set(c, l = []);
			for (let i = f.first * 3; i < (f.last + 1) * 3; i++) l.push(idx[i]);
		}
		if (byColor.size === 0) byColor.set(base, idx);
		for (const [color, index] of byColor) out.push({ color, pos, norm: m.attributes.normal?.array ?? null, index });
	}
	return out;
}
