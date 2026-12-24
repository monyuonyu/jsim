/* 三角形の形式（STL・OBJ・glTF）を読む。単位と上の向きは直さず、ファイルの数のまま返す */
import { DEFAULT_COLOR, rgb, type RawMesh } from "./mesh.ts";

export function readStl(buf: ArrayBuffer): RawMesh[] {
	const dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
	const pos: number[] = [];
	if (n > 0 && buf.byteLength >= 84 + n * 50 && buf.byteLength < 84 + n * 50 + 1024) {
		for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos.push(dv.getFloat32(84 + i * 50 + 12 + k * 4, true));
	}
	else {
		const text = new TextDecoder().decode(buf);
		if (!/^\s*solid/.test(text)) throw new Error("not an STL file");
		for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) pos.push(Number(m[1]), Number(m[2]), Number(m[3]));
	}
	return [{ color: DEFAULT_COLOR, pos, norm: null, index: Uint32Array.from({ length: pos.length / 3 }, (_, i) => i) }];
}

/** mtl: 一緒に選んだ .mtl の中身（あれば色を付ける） */
export function readObj(text: string, mtl = ""): RawMesh[] {
	const colors = new Map<string, string>();
	let cur = "";
	for (const l of mtl.split("\n")) {
		const w = l.trim().split(/\s+/);
		if (w[0] === "newmtl") cur = w.slice(1).join(" ");
		else if (w[0] === "Kd") colors.set(cur, rgb(w.slice(1).map(Number)));
	}
	const v: number[] = [], vn: number[] = [], out = new Map<string, { pos: number[]; norm: number[]; ok: boolean }>();
	let color = DEFAULT_COLOR;
	for (const l of text.replace(/\\\r?\n/g, " ").split("\n")) {
		const w = l.trim().split(/\s+/);
		if (w[0] === "v") v.push(Number(w[1]), Number(w[2]), Number(w[3]));
		else if (w[0] === "vn") vn.push(Number(w[1]), Number(w[2]), Number(w[3]));
		else if (w[0] === "usemtl") color = colors.get(w.slice(1).join(" ")) ?? DEFAULT_COLOR;
		else if (w[0] === "f") {
			let g = out.get(color);
			if (g === undefined) out.set(color, g = { pos: [], norm: [], ok: true });
			const c = w.slice(1).map(s => s.split("/").map(Number)), at = (i: number, a: number[]) => (i < 0 ? a.length / 3 + i : i - 1);
			for (let i = 1; i + 1 < c.length; i++) for (const q of [c[0], c[i], c[i + 1]]) {
				const a = at(q[0], v);
				g.pos.push(v[a * 3], v[a * 3 + 1], v[a * 3 + 2]);
				if (q[2]) { const b = at(q[2], vn); g.norm.push(vn[b * 3], vn[b * 3 + 1], vn[b * 3 + 2]); }
				else { g.ok = false; g.norm.push(0, 0, 0); }
			}
		}
	}
	return [...out].map(([c, g]) => ({ color: c, pos: g.pos, norm: g.ok ? g.norm : null, index: Uint32Array.from({ length: g.pos.length / 3 }, (_, i) => i) }));
}

/** glTF の読み込みはエンジンの物を使う。エンジンは z が上に直すので、ほかの形式と同じく、ファイルの数（y が上）に戻して返す */
export async function readGltf(buf: ArrayBuffer): Promise<{ meshes: RawMesh[]; notes: string[] }> {
	const { loadGltf, quatFromEuler, mat3FromQuat } = await import("purin-engine");
	const { parts, films, notes } = await loadGltf(buf, { develop: false, fine: 0 });
	const meshes = parts.map(({ mesh, s, at, r, c, m, ro, pbr }, k): RawMesh => {
		const v = (mesh as { vertices: Float32Array }).vertices, n = v.length / 6, R = mat3FromQuat(quatFromEuler(r ?? [0, 0, 0])), pos = new Float64Array(n * 3), norm = new Float64Array(n * 3);
		for (let i = 0; i < n; i++) {
			const p = [0, 1, 2].map(a => v[i * 6 + a] * s![a]), q = [0, 1, 2].map(a => v[i * 6 + 3 + a] / s![a]);
			const [x, y, z] = [0, 1, 2].map(a => R[a * 3] * p[0] + R[a * 3 + 1] * p[1] + R[a * 3 + 2] * p[2] + at![a]), [nx, ny, nz] = [0, 1, 2].map(a => R[a * 3] * q[0] + R[a * 3 + 1] * q[1] + R[a * 3 + 2] * q[2]);
			pos.set([x, z, -y], i * 3);
			norm.set([nx, nz, -ny], i * 3);
		}
		// 材質が書いていない時、glTF の約束では「ざらざらの白い金属」になる。黒ずんで見えるだけなので、ほかの形式と同じ色にする
		const bare = !films[k] && c === "#ffffff" && ro === 1 && pbr?.metal === 1;
		return { color: bare ? DEFAULT_COLOR : c!, pos, norm, index: mesh!.index, ...(bare ? {} : { look: { ...(ro === undefined ? {} : { ro }), ...(pbr ? { pbr } : {}), ...(m === "glass" ? { m } : {}), ...(films[k] ? { film: films[k] } : {}) } }), ...(films[k] && mesh!.uv ? { uv: mesh!.uv } : {}) };
	});
	return { meshes, notes };
}
