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

interface Gltf {
	scene?: number; scenes?: { nodes?: number[] }[];
	nodes?: { children?: number[]; mesh?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
	meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number; extensions?: object }[] }[];
	materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
	accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[];
	bufferViews?: { buffer: number; byteOffset?: number; byteStride?: number }[];
	buffers?: { uri?: string }[];
}

export function readGltf(buf: ArrayBuffer): RawMesh[] {
	const dv = new DataView(buf);
	let json: Gltf, bin: DataView | null = null;
	if (dv.byteLength > 20 && dv.getUint32(0, true) === 0x46546c67) {
		const n = dv.getUint32(12, true);
		json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n))) as Gltf;
		if (buf.byteLength > 28 + n) bin = new DataView(buf, 28 + n);
	}
	else json = JSON.parse(new TextDecoder().decode(buf)) as Gltf;
	const bufs = (json.buffers ?? []).map(b => {
		if (b.uri === undefined) return bin;
		const m = b.uri.match(/^data:[^,]*;base64,(.*)$/);
		if (m === null) throw new Error("glTF with separate files: use a .glb file");
		return new DataView(Uint8Array.from(atob(m[1]), c => c.charCodeAt(0)).buffer);
	});
	const read = (i: number): Float64Array => {
		const a = json.accessors![i], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] ?? 1, out = new Float64Array(a.count * n);
		if (a.bufferView === undefined) return out;
		const bv = json.bufferViews![a.bufferView], d = bufs[bv.buffer]!, [get, bytes, max] = ({
			5120: ["getInt8", 1, 127], 5121: ["getUint8", 1, 255], 5122: ["getInt16", 2, 32767], 5123: ["getUint16", 2, 65535], 5125: ["getUint32", 4, 1], 5126: ["getFloat32", 4, 1],
		} as Record<number, [string, number, number]>)[a.componentType];
		const stride = bv.byteStride ?? bytes * n, base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
		for (let k = 0; k < a.count; k++) for (let j = 0; j < n; j++)
			out[k * n + j] = (d as unknown as Record<string, (o: number, le: boolean) => number>)[get](base + k * stride + j * bytes, true) / (a.normalized ? max : 1);
		return out;
	};
	const mul = (a: number[], b: number[]) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + i % 4] * b[(i >> 2) * 4 + k], 0));
	const out: RawMesh[] = [], nodes = json.nodes ?? [];
	const visit = (i: number, parent: number[], depth: number) => {
		const nd = nodes[i];
		if (nd === undefined || depth > 200) return;
		const [x, y, z, w] = nd.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = nd.scale ?? [1, 1, 1], [tx, ty, tz] = nd.translation ?? [0, 0, 0];
		const m = mul(parent, nd.matrix ?? [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
			2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1]);
		for (const p of nd.mesh === undefined ? [] : json.meshes![nd.mesh].primitives) {
			if ((p.mode ?? 4) !== 4) continue;
			if (p.extensions && "KHR_draco_mesh_compression" in p.extensions) throw new Error("Draco-compressed glTF is not supported");
			const src = read(p.attributes.POSITION), pos = new Float64Array(src.length);
			for (let k = 0; k < src.length; k += 3) for (let r = 0; r < 3; r++) pos[k + r] = m[r] * src[k] + m[4 + r] * src[k + 1] + m[8 + r] * src[k + 2] + m[12 + r];
			let norm: Float64Array | null = null;
			if (p.attributes.NORMAL !== undefined) {
				// 向きは余因子行列で回す（伸び縮みや裏返しがあっても正しい）
				const c = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8], m[9] * m[2] - m[10] * m[1], m[10] * m[0] - m[8] * m[2], m[8] * m[1] - m[9] * m[0], m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]];
				const s = read(p.attributes.NORMAL);
				norm = new Float64Array(s.length);
				for (let k = 0; k < s.length; k += 3) for (let r = 0; r < 3; r++) norm[k + r] = c[r] * s[k] + c[3 + r] * s[k + 1] + c[6 + r] * s[k + 2];
			}
			const mat = p.material === undefined ? undefined : json.materials?.[p.material];
			out.push({ color: rgb(mat?.pbrMetallicRoughness?.baseColorFactor ?? (mat ? [0.8, 0.8, 0.8] : null), true), pos, norm, index: p.indices === undefined ? Uint32Array.from({ length: pos.length / 3 }, (_, k) => k) : read(p.indices) });
		}
		for (const c of nd.children ?? []) visit(c, m, depth + 1);
	};
	const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	for (const r of json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i)) visit(r, id, 0);
	return out;
}
