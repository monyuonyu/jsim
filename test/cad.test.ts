// 3D の形の取り込み: 大きさ・面の向き・体積・色が、答えの分かっている形と合うか
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { convert, decode, encode, pack, triangles, type RawMesh, type Shape3D } from "../app/src/cad/mesh.ts";
import { readGltf, readObj, readStl } from "../app/src/cad/formats.ts";
import { readCad, type Occt } from "../app/src/cad/occt.ts";
import { near } from "./lib/run.ts";

/** 囲まれた体積（面が外を向いていれば正） */
function volume(s: Shape3D): number {
	let v = 0;
	for (const g of s.groups) for (let i = 0; i < g.index.length; i += 3) {
		const [a, b, c] = [0, 1, 2].map(k => [0, 1, 2].map(j => g.pos[g.index[i + k] * 3 + j] / 65534 * s.size[j]));
		v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
	}
	return v;
}
/** 面の並びから出した向きと、持っている向きが合っているか（描く時と同じ直し方で） */
function normalsAgree(s: Shape3D): void {
	for (const g of s.groups) for (let i = 0; i < g.index.length; i += 3) {
		const p = [0, 1, 2].map(k => [0, 1, 2].map(j => g.pos[g.index[i + k] * 3 + j] / 65534 * s.size[j]));
		const u = p[1].map((v, j) => v - p[0][j]), w = p[2].map((v, j) => v - p[0][j]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
		const m = [0, 1, 2].map(j => g.norm[g.index[i] * 3 + j] / s.size[j]), l = Math.hypot(...n) * Math.hypot(...m);
		if (l > 1e-12) assert.ok((n[0] * m[0] + n[1] * m[1] + n[2] * m[2]) / l > 0.5);
	}
}
const CUBE_V = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [0, 1, 0], [0, 0, 3], [2, 0, 3], [2, 1, 3], [0, 1, 3]];
const CUBE_F = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [3, 4, 8, 7], [2, 3, 7, 6], [4, 1, 5, 8]];
const OBJ = CUBE_V.map(v => `v ${v.join(" ")}`).join("\n") + "\nusemtl red\n" + CUBE_F.slice(0, 3).map(f => `f ${f.join(" ")}`).join("\n") + "\nusemtl blue\n" + CUBE_F.slice(3).map(f => `f ${f.join(" ")}`).join("\n");

test("OBJ: 2×1×3 の箱。色は 2 組、体積 6", () => {
	const s = pack(readObj(OBJ, "newmtl red\nKd 1 0 0\nnewmtl blue\nKd 0 0 1"));
	assert.deepEqual(s.size, [2, 1, 3]);
	assert.deepEqual(s.groups.map(g => g.color), ["#ff0000", "#0000ff"]);
	assert.equal(triangles(s), 12);
	near(volume(s), 6, 1e-3, "体積");
	normalsAgree(s);
});
test("単位と上の向きを直す（mm、y が上）", () => {
	const s = pack(readObj(OBJ).map((m: RawMesh) => convert(m, 0.001, true)));
	[0.002, 0.003, 0.001].forEach((v, i) => near(s.size[i], v, 1e-9, "大きさ"));
	near(volume(s), 6e-9, 1e-3, "体積（裏返っていない）");
	normalsAgree(s);
});
test("STL: 文字の形式と 2 進の形式で同じ形になる", () => {
	const m = readObj(OBJ)[0], n = m.index.length / 3, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
	dv.setUint32(80, n, true);
	let text = "solid x\n";
	for (let i = 0; i < n; i++) { text += "facet normal 0 0 0\nouter loop\n"; for (let k = 0; k < 3; k++) { text += `vertex ${[0, 1, 2].map(j => m.pos[(i * 3 + k) * 3 + j]).join(" ")}\n`; for (let j = 0; j < 3; j++) dv.setFloat32(84 + i * 50 + 12 + (k * 3 + j) * 4, m.pos[(i * 3 + k) * 3 + j], true); } text += "endloop\nendfacet\n"; }
	const a = pack(readStl(new TextEncoder().encode(text).buffer as ArrayBuffer)), b = pack(readStl(buf));
	assert.deepEqual(a, b);
	near(volume(a), 6, 1e-3, "体積");
});
/** 絵の材質も付けられる glTF（OBJ の箱から） */
function gltf(change: (j: any) => void = () => {}): ArrayBuffer {
	const m = readObj(OBJ)[0], bytes = new Uint8Array(Float32Array.from(m.pos).buffer);
	const json: any = { asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ children: [1], translation: [10, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }, { mesh: 0, scale: [2, 2, 2] }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
		accessors: [{ bufferView: 0, componentType: 5126, count: m.pos.length / 3, type: "VEC3" }], bufferViews: [{ buffer: 0, byteLength: bytes.length }],
		buffers: [{ byteLength: bytes.length, uri: "data:application/octet-stream;base64," + Buffer.from(bytes).toString("base64") }] };
	change(json);
	return new TextEncoder().encode(JSON.stringify(json)).buffer as ArrayBuffer;
}
test("glTF: 親子の位置・回転・裏返し・色", async () => {
	const { meshes: r, notes } = await readGltf(gltf()), s = pack(r);
	assert.deepEqual(notes, []);
	normalsAgree(s);
	assert.equal(s.groups[0].color, "#ff0000");
	[2, 4, 6].forEach((v, i) => near(s.size[i], v, 1e-6, "大きさ"));
	near(volume(s), 48, 1e-3, "体積");
	assert.ok(Math.min(...Array.from(r[0].pos as Float64Array).filter((_, i) => i % 3 === 0)) > 7.9);  // x へ 10 動いている
});
test("ファイルに入れて読み直すと、1 ビットも変わらない", async () => {
	const s = pack(readObj(OBJ, "newmtl red\nKd 1 0 0"));
	assert.deepEqual(await decode(await encode(s)), s);
});
test("glTF: 貼った絵・ざらつき・金属も、ファイルに入れて読み直せる", async () => {
	const uv = Buffer.from(Float32Array.from({ length: 72 }, (_, i) => i / 16).buffer), pbr = { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 }, roughnessFactor: 0.6 };
	const { meshes } = await readGltf(gltf(j => {
		const n = j.accessors[0].count;
		j.buffers.push({ byteLength: n * 8, uri: "data:application/octet-stream;base64," + uv.subarray(0, n * 8).toString("base64") });
		j.bufferViews.push({ buffer: 1, byteLength: n * 8 });
		j.accessors.push({ bufferView: 1, componentType: 5126, count: n, type: "VEC2" });
		j.meshes[0].primitives[0].attributes.TEXCOORD_0 = 1;
		j.images = ["image/png;base64,AQID", "image/jpeg;base64,BAUGBw=="].map(x => ({ uri: "data:" + x }));
		j.textures = [{ source: 0 }, { source: 1 }];
		j.materials = [{ pbrMetallicRoughness: pbr, emissiveTexture: { index: 1 }, emissiveFactor: [1, 0.5, 0] }, { pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1], metallicFactor: 0.25, roughnessFactor: 0.5 } }];
		j.meshes[0].primitives.push({ attributes: { POSITION: 0 }, material: 1 });
	})), s = pack(meshes), back = await decode(await encode(s));
	assert.deepEqual(back, s);
	const [skin, plain] = back.groups, film = skin.look!.film!;
	assert.deepEqual([film.color!.type, [...film.color!.data], [...film.mixed!.data], film.rough, film.normal, film.light], ["image/png", [1, 2, 3], [4, 5, 6, 7], 0.6, undefined, [1, 0.5, 0]]);
	assert.equal(film.glow, film.mixed); // 同じ絵は 1 つだけ入る
	assert.equal(skin.uv!.length, skin.pos.length / 3 * 2);
	assert.deepEqual([plain.color, plain.uv, plain.look], ["#0000ff", undefined, { ro: 0.5, pbr: { metal: 0.25 } }]);
});
test("glTF: 材質が書いていなければ、ほかの形式と同じ色にする", async () => {
	const { meshes: [m] } = await readGltf(gltf(j => { delete j.meshes[0].primitives[0].material; }));
	assert.deepEqual([m.color, m.look], ["#b4bac0", undefined]);
});
test("壊れたファイルは誤りになる", async () => {
	assert.throws(() => readStl(new TextEncoder().encode("hello").buffer as ArrayBuffer));
	assert.throws(() => pack([]));
	await assert.rejects(readGltf(new TextEncoder().encode("{").buffer as ArrayBuffer), /glTF として読めません/);
});

/** 10×20×30 の箱と半径 5・高さ 40 の円柱を持つ STEP を、単位を変えて作る代わりに、最小の箱の STEP を書く */
function boxStep(unit: string, x: number, y: number, z: number): string {
	const L: string[] = [], id = (s: string) => { L.push(`#${L.length + 1}=${s};`); return `#${L.length}`; };
	const pt = (p: number[]) => id(`CARTESIAN_POINT('',(${p.map(v => v.toFixed(6)).join()}))`), dir = (d: number[]) => id(`DIRECTION('',(${d.map(v => v.toFixed(1)).join()}))`);
	const P = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]], V = P.map(p => id(`VERTEX_POINT('',${pt(p)})`)), E = new Map<string, string>();
	const edge = (a: number, b: number) => {
		const k = a < b ? `${a},${b}` : `${b},${a}`, [s, e] = a < b ? [a, b] : [b, a];
		if (!E.has(k)) { const d = P[e].map((v, i) => v - P[s][i]), l = Math.hypot(...d); E.set(k, id(`EDGE_CURVE('',${V[s]},${V[e]},${id(`LINE('',${pt(P[s])},${id(`VECTOR('',${dir(d.map(v => v / l))},1.)`)})`)},.T.)`)); }
		return id(`ORIENTED_EDGE('',*,*,${E.get(k)},.${a < b ? "T" : "F"}.)`);
	};
	const faces = ([[[0, 3, 2, 1], [0, 0, -1], [1, 0, 0]], [[4, 5, 6, 7], [0, 0, 1], [1, 0, 0]], [[0, 1, 5, 4], [0, -1, 0], [1, 0, 0]], [[2, 3, 7, 6], [0, 1, 0], [1, 0, 0]], [[1, 2, 6, 5], [1, 0, 0], [0, 1, 0]], [[3, 0, 4, 7], [-1, 0, 0], [0, 1, 0]]] as [number[], number[], number[]][])
		.map(([v, n, r]) => id(`ADVANCED_FACE('',(${id(`FACE_OUTER_BOUND('',${id(`EDGE_LOOP('',(${v.map((a, i) => edge(a, v[(i + 1) % 4])).join()}))`)},.T.)`)}),${id(`PLANE('',${id(`AXIS2_PLACEMENT_3D('',${pt(P[v[0]])},${dir(n)},${dir(r)})`)})`)},.T.)`));
	const brep = id(`MANIFOLD_SOLID_BREP('box',${id(`CLOSED_SHELL('',(${faces.join()}))`)})`), lu = id(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(${unit},.METRE.))`);
	const ctx = id(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${id(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-7),${lu},'','')`)}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${lu},${id("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))")},${id("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())")}))REPRESENTATION_CONTEXT('',''))`);
	const rep = id(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${id(`AXIS2_PLACEMENT_3D('',${pt([0, 0, 0])},${dir([0, 0, 1])},${dir([1, 0, 0])})`)},${brep}),${ctx})`), app = id("APPLICATION_CONTEXT('automotive design')");
	id(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`);
	const prod = id(`PRODUCT('box','box','',(${id(`PRODUCT_CONTEXT('',${app},'mechanical')`)}))`), def = id(`PRODUCT_DEFINITION('design','',${id(`PRODUCT_DEFINITION_FORMATION('','',${prod})`)},${id(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`)})`);
	id(`SHAPE_DEFINITION_REPRESENTATION(${id(`PRODUCT_DEFINITION_SHAPE('','',${def})`)},${rep})`);
	return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('','',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${L.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
}
test("STEP: 単位が mm でも m でも、実寸で読める", async () => {
	const o = await (createRequire(import.meta.url)("occt-import-js") as () => Promise<Occt>)();
	for (const [unit, k] of [[".MILLI.", 1000], ["$", 1]] as [string, number][]) {
		const s = pack(readCad(o, "step", new TextEncoder().encode(boxStep(unit, 1.2 * k, 0.8 * k, 1.5 * k))));
		[1.2, 0.8, 1.5].forEach((v, i) => near(s.size[i], v, 1e-6, "大きさ"));
		near(volume(s), 1.44, 1e-3, "体積");
		normalsAgree(s);
	}
	assert.throws(() => readCad(o, "step", new TextEncoder().encode("not a step file")));
});
