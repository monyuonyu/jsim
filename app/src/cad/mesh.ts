/*
 * CAD や 3D のファイルから取り込んだ形。画面・Worker・試験のどこからでも使える（DOM を使わない）。
 *
 * 持ち方: 色ごとに 1 組の三角形。点は、形を囲む箱の中の割合（-0.5〜0.5）を 16 ビットで持つ。
 * 箱の大きさ（size、m）を掛ければ実寸になり、部品の大きさを変えればそのまま伸び縮みする。
 */
import type { Film, Part, PictureFile, Skin } from "purin-engine";

export type Vec = [number, number, number];
/** 色のほかの、材質の値。film は貼る絵（ファイルのまま持ち、描く前に skin にする） */
export interface Look { ro?: number; m?: "glass"; pbr?: Part["pbr"]; film?: Film }
/** 読み取ったままの形。pos は m、z が上。norm は無ければ面から作る */
export interface RawMesh { color: string; pos: ArrayLike<number>; norm: ArrayLike<number> | null; index: ArrayLike<number>; uv?: ArrayLike<number>; look?: Look }
export interface Group { color: string; pos: Int16Array; norm: Int8Array; index: Uint32Array; /** 絵の中の場所 */ uv?: Float32Array; look?: Look; skin?: Skin }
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
	return { ...m, pos: f(m.pos, scale), norm: m.norm === null ? null : f(m.norm, 1) };
}

/** 絵の中の場所は、この細かさに丸める（512 画素の絵の 1/16 画素） */
const UV = 8192;

/** 色と材質ごとにまとめて、箱の割合に直す */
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
	const byLook = new Map<string, RawMesh[]>(), films = new Map<Film, number>();
	for (const m of meshes) {
		const { film, ...rest } = m.look ?? {};
		if (film && !films.has(film)) films.set(film, films.size);
		const key = [m.color, JSON.stringify(rest), film ? films.get(film) : "", m.uv ? "uv" : ""].join("|"), l = byLook.get(key);
		if (l) l.push(m); else byLook.set(key, [m]);
	}
	const groups: Group[] = [];
	for (const list of byLook.values()) {
		const { color, look } = list[0], pos: number[] = [], norm: number[] = [], uv: number[] = [], index: number[] = [], seen = new Map<string, number>();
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
					const place = m.uv ? [Math.round(m.uv[i * 2] * UV) / UV, Math.round(m.uv[i * 2 + 1] * UV) / UV] : [], key = q.join() + "|" + b.join() + "|" + place.join();
					let j = seen.get(key);
					if (j === undefined) { j = pos.length / 3; seen.set(key, j); pos.push(...q); norm.push(...b); uv.push(...place); }
					return j;
				});
				if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) index.push(...tri);
			}
		}
		if (index.length > 0) groups.push({ color, pos: Int16Array.from(pos, v => Math.max(-32767, Math.min(32767, v))), norm: Int8Array.from(norm), index: Uint32Array.from(index), ...(uv.length > 0 ? { uv: Float32Array.from(uv) } : {}), ...(look ? { look } : {}) });
	}
	if (groups.length === 0) throw new Error("no triangles");
	return { size, groups };
}

// ---- モデルのファイル（.cfg）に入れるための文字列 ----

async function through(data: Uint8Array, s: GenericTransformStream): Promise<Uint8Array> {
	return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(s as ReadableWritablePair<Uint8Array, BufferSource>)).arrayBuffer());
}

/** 頭に書く、材質の値。絵は files の番号で指す */
interface FilmHead { color?: number; normal?: number; mixed?: number; glow?: number; strength: number; rough: number; metal: number; cut?: true; light?: Vec }
interface Head { v: number; size: Vec; g: [string, number, number, { uv?: boolean; look?: Omit<Look, "film"> & { film?: number } }?][]; films?: FilmHead[]; files?: [string, number][] }
export const PICTURES = ["color", "normal", "mixed", "glow"] as const;

/** 番号は前との差にしてから縮める（近い番号が続くので、よく縮む）。材質が色だけなら、前の版の jsim でも読める 1 の形で書く */
export async function encode(s: Shape3D): Promise<string> {
	const films = [...new Set(s.groups.flatMap(g => g.look?.film ?? []))], files = [...new Set(films.flatMap(f => PICTURES.flatMap(k => f[k] ?? [])))], rich = s.groups.some(g => g.look);
	const about: Head = {
		v: rich ? 2 : 1, size: s.size,
		g: s.groups.map(g => {
			if (!rich) return [g.color, g.pos.length / 3, g.index.length];
			const { film, ...rest } = g.look ?? {};
			return [g.color, g.pos.length / 3, g.index.length, { ...(g.uv ? { uv: true } : {}), look: { ...rest, ...(film ? { film: films.indexOf(film) } : {}) } }];
		}),
		...(films.length === 0 ? {} : {
			films: films.map(f => ({ strength: f.strength, rough: f.rough, metal: f.metal, ...(f.cut ? { cut: f.cut } : {}), ...(f.light ? { light: f.light } : {}), ...Object.fromEntries(PICTURES.flatMap(k => (f[k] ? [[k, files.indexOf(f[k])]] : []))) })),
			files: files.map((f): [string, number] => [f.type, f.data.length]),
		}),
	};
	const head = new TextEncoder().encode(JSON.stringify(about));
	const total = 4 + head.length + s.groups.reduce((a, g) => a + g.pos.length * 3 + g.index.length * 4 + (g.uv?.length ?? 0) * 4, 0) + files.reduce((a, f) => a + f.data.length, 0), out = new Uint8Array(total), dv = new DataView(out.buffer);
	dv.setUint32(0, head.length, true);
	out.set(head, 4);
	let o = 4 + head.length;
	for (const g of s.groups) {
		for (let i = 0; i < g.pos.length; i++, o += 2) dv.setInt16(o, (g.pos[i] - (i >= 3 ? g.pos[i - 3] : 0)) << 16 >> 16, true);
		for (let i = 0; i < g.norm.length; i++, o++) dv.setInt8(o, g.norm[i]);
		for (let i = 0; i < g.index.length; i++, o += 4) dv.setInt32(o, g.index[i] - (i > 0 ? g.index[i - 1] : 0), true);
		if (g.uv) for (let i = 0; i < g.uv.length; i++, o += 4) dv.setInt32(o, Math.round(g.uv[i] * UV) - (i >= 2 ? Math.round(g.uv[i - 2] * UV) : 0), true);
	}
	for (const f of files) { out.set(f.data, o); o += f.data.length; }
	const z = await through(out, new CompressionStream("deflate-raw"));
	let b = "";
	for (let i = 0; i < z.length; i += 8192) b += String.fromCharCode(...z.subarray(i, i + 8192));
	return btoa(b);
}

const isColor = (c: unknown): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/.test(c);
/** 数か、数の並びだけを通す（ファイルは人から渡された物かもしれない） */
function safePbr(p: unknown): Part["pbr"] {
	const out: Record<string, unknown> = {}, ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
	for (const [k, v] of Object.entries((p ?? {}) as object)) {
		if (["metal", "ior", "clear", "depth", "coat", "coatRough"].includes(k) && ok(v)) out[k] = v;
		if (k === "emit" && Array.isArray(v) && v.length === 3 && v.every(ok)) out[k] = v;
	}
	return out;
}

export async function decode(text: string): Promise<Shape3D> {
	const b = atob(text), z = new Uint8Array(b.length);
	for (let i = 0; i < b.length; i++) z[i] = b.charCodeAt(i);
	const d = await through(z, new DecompressionStream("deflate-raw")), dv = new DataView(d.buffer, d.byteOffset), n = dv.getUint32(0, true);
	const head = JSON.parse(new TextDecoder().decode(d.subarray(4, 4 + n))) as Head;
	if (head.v !== 1 && head.v !== 2) throw new Error("unknown version");
	let o = 4 + n;
	const raw = head.g.map(([color, np, ni, more]) => {
		const pos = new Int16Array(np * 3), norm = new Int8Array(np * 3), index = new Uint32Array(ni);
		for (let i = 0; i < pos.length; i++, o += 2) pos[i] = dv.getInt16(o, true) + (i >= 3 ? pos[i - 3] : 0);
		for (let i = 0; i < norm.length; i++, o++) norm[i] = dv.getInt8(o);
		for (let i = 0; i < ni; i++, o += 4) { index[i] = dv.getInt32(o, true) + (i > 0 ? index[i - 1] : 0); if (index[i] >= np) throw new Error("broken shape"); }
		if (!more?.uv) return { color, pos, norm, index, more };
		const at = new Int32Array(np * 2);
		for (let i = 0; i < at.length; i++, o += 4) at[i] = dv.getInt32(o, true) + (i >= 2 ? at[i - 2] : 0);
		return { color, pos, norm, index, more, uv: Float32Array.from(at, v => v / UV) };
	});
	const files = (head.files ?? []).map(([type, long]): PictureFile => {
		if (!/^image\/[\w.+-]+$/.test(type) || o + long > d.length) throw new Error("broken shape");
		return { type, data: d.slice(o, o += long) };
	});
	const films = (head.films ?? []).map((f): Film => ({ strength: Number(f.strength), rough: Number(f.rough), metal: Number(f.metal), ...(f.cut ? { cut: true } : {}), ...(Array.isArray(f.light) ? { light: [0, 1, 2].map(k => Math.max(0, Number(f.light![k]) || 0)) as Vec } : {}), ...Object.fromEntries(PICTURES.flatMap(k => (f[k] !== undefined && files[f[k]] ? [[k, files[f[k]]]] : []))) }));
	const groups = raw.map(({ color, more, ...g }): Group => {
		const l = more?.look, film = l?.film === undefined ? undefined : films[l.film];
		return { color: isColor(color) ? color : "#aeb4ba", ...g, ...(l ? { look: { ...(typeof l.ro === "number" ? { ro: l.ro } : {}), ...(l.pbr ? { pbr: safePbr(l.pbr) } : {}), ...(l.m === "glass" ? { m: l.m } : {}), ...(film ? { film } : {}) } } : {}) };
	});
	return { size: head.size, groups };
}

export const DEFAULT_COLOR = "#b4bac0";
/** 0〜1 の赤緑青 → #rrggbb。linear なら、光の量の値（glTF）を画面の値に直す */
export function rgb(c: ArrayLike<number> | null | undefined, linear = false): string {
	if (!c || c.length < 3) return DEFAULT_COLOR;
	return "#" + [0, 1, 2].map(i => { const v = Math.min(1, Math.max(0, c[i])); return Math.round((linear ? Math.pow(v, 1 / 2.2) : v) * 255).toString(16).padStart(2, "0"); }).join("");
}
