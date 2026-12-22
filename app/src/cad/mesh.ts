/*
 * CAD や 3D のファイルから取り込んだ形。画面・Worker・試験のどこからでも使える（DOM を使わない）。
 *
 * 持ち方: 色ごとに 1 組の三角形。点は、形を囲む箱の中の割合（-0.5〜0.5）を 16 ビットで持つ。
 * 箱の大きさ（size、m）を掛ければ実寸になり、部品の大きさを変えればそのまま伸び縮みする。
 */
export type Vec = [number, number, number];
/** 読み取ったままの形。pos は m、z が上。norm は無ければ面から作る */
export interface RawMesh { color: string; pos: ArrayLike<number>; norm: ArrayLike<number> | null; index: ArrayLike<number> }
export interface Group { color: string; pos: Int16Array; norm: Int8Array; index: Uint32Array }
export interface Shape3D { size: Vec; groups: Group[] }

export const triangles = (s: Shape3D): number => s.groups.reduce((a, g) => a + g.index.length / 3, 0);

/** 単位と上の向きを直す。upY なら、y が上のファイルを起こす */
export function convert(m: RawMesh, scale: number, upY: boolean): RawMesh {
	const f = (a: ArrayLike<number>, k: number) => {
		const o = new Float64Array(a.length);
		for (let i = 0; i < a.length; i += 3) {
			o[i] = a[i] * k;
			o[i + 1] = (upY ? -a[i + 2] : a[i + 1]) * k;
			o[i + 2] = (upY ? a[i + 1] : a[i + 2]) * k;
		}
		return o;
	};
	return { color: m.color, pos: f(m.pos, scale), norm: m.norm === null ? null : f(m.norm, 1), index: m.index };
}

/** 色ごとにまとめて、箱の割合に直す */
export function pack(meshes: RawMesh[]): Shape3D {
	const lo: Vec = [Infinity, Infinity, Infinity], hi: Vec = [-Infinity, -Infinity, -Infinity];
	for (const m of meshes)
		for (let i = 0; i < m.index.length; i++) for (let k = 0; k < 3; k++) {
			const v = m.pos[m.index[i] * 3 + k];
			if (!Number.isFinite(v)) throw new Error("bad coordinates");
			if (v < lo[k]) lo[k] = v;
			if (v > hi[k]) hi[k] = v;
		}
	if (lo[0] === Infinity) throw new Error("no triangles");
	const size = lo.map((v, k) => Math.max(hi[k] - v, 1e-4)) as Vec, mid = lo.map((v, k) => (v + hi[k]) / 2);
	const byColor = new Map<string, RawMesh[]>();
	for (const m of meshes) { const l = byColor.get(m.color); if (l) l.push(m); else byColor.set(m.color, [m]); }
	const groups: Group[] = [];
	for (const [color, list] of byColor) {
		const pos: number[] = [], norm: number[] = [], index: number[] = [], seen = new Map<string, number>();
		for (const m of list) {
			for (let t = 0; t + 2 < m.index.length; t += 3) {
				const id = [m.index[t], m.index[t + 1], m.index[t + 2]];
				let flat: number[] | null = null;
				if (m.norm === null) {
					const p = id.map(i => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]]);
					const u = p[1].map((v, k) => v - p[0][k]), w = p[2].map((v, k) => v - p[0][k]);
					flat = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
				}
				const tri = id.map(i => {
					const q = [0, 1, 2].map(k => Math.round((m.pos[i * 3 + k] - mid[k]) / size[k] * 65534));
					// 向きは、伸び縮みの逆を先に掛けておく（描く時に大きさで割るので、実寸で正しい向きになる）
					const n = (flat ?? [m.norm![i * 3], m.norm![i * 3 + 1], m.norm![i * 3 + 2]]).map((v, k) => v * size[k]);
					const l = Math.max(Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])) || 1, b = n.map(v => Math.round(v / l * 127));
					const key = q.join() + "|" + b.join();
					let j = seen.get(key);
					if (j === undefined) { j = pos.length / 3; seen.set(key, j); pos.push(...q); norm.push(...b); }
					return j;
				});
				if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) index.push(...tri);
			}
		}
		if (index.length > 0) groups.push({ color, pos: Int16Array.from(pos, v => Math.max(-32767, Math.min(32767, v))), norm: Int8Array.from(norm), index: Uint32Array.from(index) });
	}
	if (groups.length === 0) throw new Error("no triangles");
	return { size, groups };
}

// ---- モデルのファイル（.cfg）に入れるための文字列 ----

async function through(data: Uint8Array, s: GenericTransformStream): Promise<Uint8Array> {
	return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(s as ReadableWritablePair<Uint8Array, BufferSource>)).arrayBuffer());
}

/** 番号は前との差にしてから縮める（近い番号が続くので、よく縮む） */
export async function encode(s: Shape3D): Promise<string> {
	const head = new TextEncoder().encode(JSON.stringify({ v: 1, size: s.size, g: s.groups.map(g => [g.color, g.pos.length / 3, g.index.length]) }));
	const total = 4 + head.length + s.groups.reduce((a, g) => a + g.pos.length * 3 + g.index.length * 4, 0), out = new Uint8Array(total), dv = new DataView(out.buffer);
	dv.setUint32(0, head.length, true);
	out.set(head, 4);
	let o = 4 + head.length;
	for (const g of s.groups) {
		for (let i = 0; i < g.pos.length; i++, o += 2) dv.setInt16(o, (g.pos[i] - (i >= 3 ? g.pos[i - 3] : 0)) << 16 >> 16, true);
		for (let i = 0; i < g.norm.length; i++, o++) dv.setInt8(o, g.norm[i]);
		for (let i = 0; i < g.index.length; i++, o += 4) dv.setInt32(o, g.index[i] - (i > 0 ? g.index[i - 1] : 0), true);
	}
	const z = await through(out, new CompressionStream("deflate-raw"));
	let b = "";
	for (let i = 0; i < z.length; i += 8192) b += String.fromCharCode(...z.subarray(i, i + 8192));
	return btoa(b);
}

export async function decode(text: string): Promise<Shape3D> {
	const b = atob(text), z = new Uint8Array(b.length);
	for (let i = 0; i < b.length; i++) z[i] = b.charCodeAt(i);
	const d = await through(z, new DecompressionStream("deflate-raw")), dv = new DataView(d.buffer, d.byteOffset), n = dv.getUint32(0, true);
	const head = JSON.parse(new TextDecoder().decode(d.subarray(4, 4 + n))) as { v: number; size: Vec; g: [string, number, number][] };
	if (head.v !== 1) throw new Error("unknown version");
	let o = 4 + n;
	const groups = head.g.map(([color, np, ni]): Group => {
		const pos = new Int16Array(np * 3), norm = new Int8Array(np * 3), index = new Uint32Array(ni);
		for (let i = 0; i < pos.length; i++, o += 2) pos[i] = dv.getInt16(o, true) + (i >= 3 ? pos[i - 3] : 0);
		for (let i = 0; i < norm.length; i++, o++) norm[i] = dv.getInt8(o);
		for (let i = 0; i < ni; i++, o += 4) { index[i] = dv.getInt32(o, true) + (i > 0 ? index[i - 1] : 0); if (index[i] >= np) throw new Error("broken shape"); }
		return { color: /^#[0-9a-f]{6}$/.test(color) ? color : "#aeb4ba", pos, norm, index };
	});
	return { size: head.size, groups };
}

export const DEFAULT_COLOR = "#b4bac0";
/** 0〜1 の赤緑青 → #rrggbb。linear なら、光の量の値（glTF）を画面の値に直す */
export function rgb(c: ArrayLike<number> | null | undefined, linear = false): string {
	if (!c || c.length < 3) return DEFAULT_COLOR;
	return "#" + [0, 1, 2].map(i => { const v = Math.min(1, Math.max(0, c[i])); return Math.round((linear ? Math.pow(v, 1 / 2.2) : v) * 255).toString(16).padStart(2, "0"); }).join("");
}
