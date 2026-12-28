/*
 * 真ん中の 3D の作業場（FlexSim のモデルの画面にならう）。描くのはプリンエンジン（purin-engine）。エンジンを使うのはこのファイルと parts.ts だけ。
 * 操作: 左ドラッグ = 部品を動かす（何も無い所なら画面を平行に動かす）、右ドラッグ = 回す、ホイール = 寄る・離れる、
 *       A を押しながら部品から部品へドラッグ = つなぐ、Q を押しながら = つなぎを外す、Delete = 消す
 * 指: 1 本 = 平行に動かす・部品を動かす、2 本 = 寄る・離れる・回す
 * 歩く: W A S D か矢印（指なら左下のスティック）で歩き、ドラッグで見回す。Esc で戻る
 */
import { makeBody, Physics, quatFromEuler, Renderer, type Body, type DrawItem, type Part, type Quat, type SkyChoice, type Vec3, type View } from "purin-engine";
import { DisplayEntity, Entity } from "../../src/jaamsim/internal.ts";
import { buildCad, buildConveyor, buildHall, buildItem, buildPath, buildShape, type Shape } from "./parts.ts";
import type { ModelOps } from "./model.ts";
import { clsName } from "./model.ts";
import { FloorMap, keepApart, Label, type Wish } from "./labels.ts";
import { getOutputDef } from "../../src/jaamsim/input/OutputRegistry.ts";

function out(ent: Entity, name: string, simTime: number): unknown {
	try { return getOutputDef(ent.constructor as never, name)?.get(ent, simTime); } catch { return undefined; }
}

const ID: Quat = [0, 0, 0, 1];
const turnZ = (a: number): Quat => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Visual {
	shape: Shape;
	thing: DrawItem["e"] & { rev: number };  // 部品を書き換えたら rev を進める
	p: Vec3;
	rz: number;
	size: Vec3;
	label: Label;
	body: Body | null;   // 指す・ぶつかる判定の形
	key: string;         // 形を作り直すかの目安（大きさ・点）
}
interface Item { thing: DrawItem["e"]; p: Vec3; rz: number; key: string }

/** 描く形の、床からの高さ。入荷口の門や作業台のランプは、部品の寸法より上に出ている */
const height = (parts: readonly Part[]): number => parts.reduce((h, { at, s, r }) => Math.max(h, (at?.[2] ?? 0) + (s === undefined ? 0 : r === undefined ? s[2] : Math.max(...s)) / 2), 0);

const STATE_COLORS: Record<string, string> = {
	Idle: "#e0c000", Working: "#2fbf4a", Blocked: "#d04040", Stopped: "#d04040",
	Setup: "#3b82f6", Maintenance: "#f08c00", Breakdown: "#d04040",
};
/** 部品の見える大きさがこの画素より小さければ、名札を出さない */
const TINY = 16;
const FOV = 40 * Math.PI / 180;

/**
 * 描く細かさの段。遅い PC では、見た目が変わりにくい物から順に下げる。scale は画面の点に対する倍率（の上限）。
 * grow が 0 でない段は、少ない画素で描いて前のコマに重ねる（"auto" は、描く細かさを GPU の時間に合わせてエンジンが選ぶ）
 */
const QUALITY = [
	{ shadow: 4096, msaa: 0, post: true, low: false, grow: "auto" as const, scale: 1.5 },
	{ shadow: 2048, msaa: 0, post: true, low: false, grow: "auto" as const, scale: 1 },
	{ shadow: 2048, msaa: 0, post: false, low: true, grow: 0, scale: 1 },
	{ shadow: 1024, msaa: 0, post: false, low: true, grow: 0, scale: 0.7 },
	{ shadow: 1024, msaa: 0, post: false, low: true, grow: 0, scale: 0.5 },
];
/** 重ねて描く段で、動きが止まってから描き足すコマの数。細かい所までそろったら休む */
const SETTLE = 40;

/** 建物。毎コマ同じ物として渡す（別の物として渡すと、何も変わっていなくても描き直すことになる） */
function hallItems(...at: Parameters<typeof buildHall>): Record<"floor" | "shell", DrawItem> {
	const { floor, shell } = buildHall(...at);
	return { floor: { e: { id: 1, parts: floor, rev: 0 }, p: [0, 0, 0], q: ID }, shell: { e: { id: 1, parts: shell, rev: 0 }, p: [0, 0, 0], q: ID } };
}

/** 選べる明るさ。朝・昼・夕方は、太陽の高さから空の色と影の長さを計算する */
export const LIGHTS = { factory: "factory", morning: { height: 24, turn: 70 }, noon: { height: 62, turn: -30 }, evening: { height: 7, turn: -75 } } satisfies Record<string, SkyChoice>;
export type LightName = keyof typeof LIGHTS;
export class ModelView {
	readonly canvas = document.createElement("canvas");
	readonly renderer: Renderer;
	private readonly labels = document.createElement("div");
	private crowd: { turn: number; floor: FloorMap } | null = null;  // 名札の置き場所を決めた時の、見る向きと床の埋まり方
	private target: Vec3 = [0, 0, 0];
	private radius = 22;
	private theta = 0;              // 横の角度（0 = 手前（-y）から見る）
	private phi = 0.9;              // 真上からの角度
	private visuals = new Map<Entity, Visual>();
	private items = new Map<Entity, Item>();
	private stale = true;            // モデルが変わって、画面の物をまだ合わせていない
	private links: { a: Entity; b: Entity; items: DrawItem[] }[] | null = null;
	private linkItems: DrawItem[] = [];
	private rubber: DrawItem[] = [];
	private hall = hallItems(-12, -8, 12, 8);
	private hallKey = "";
	private world = new Physics(0);
	private walls: Physics | null = null;
	private readonly owner = new Map<Body, Entity>();
	selection = new Set<Entity>();
	private keys = new Set<string>();
	private nextId = 1;

	/** 歩いている時の、足の位置と向き。null なら上から見る */
	/** 外の明るさ */
	private light: LightName = "factory";
	private walker: { x: number; y: number; yaw: number; pitch: number } | null = null;
	private stick: [number, number] = [0, 0];
	private readonly pad = document.createElement("div");
	private lastFrame = 0;
	private slow = 0;
	private level = 0;              // QUALITY の段
	private drawn: unknown[] = [];  // 前に描いた時の中身（同じなら描かない）
	private idle = true;            // 前のコマは描かなかった
	private settle = 0;             // 止まった後、あと何コマ描き足すか

	onSelect: (sel: Entity[]) => void = () => {};
	onDrop: (defId: string, x: number, y: number) => void = () => {};
	onDropFiles: (files: File[], x: number, y: number) => void = () => {};
	onMessage: (msg: string) => void = () => {};
	onContextMenu: (ent: Entity | null, x: number, y: number) => void = () => {};
	onDoubleClick: (ent: Entity) => void = () => {};
	onWalk: (on: boolean) => void = () => {};

	constructor(readonly host: HTMLElement, readonly ops: ModelOps) {
		host.appendChild(this.canvas);
		this.renderer = new Renderer(this.canvas, QUALITY[0]);
		// GPU が無く CPU で描いている時は、はじめから軽くする
		const gl = this.renderer.gl, info = gl.getExtension("WEBGL_debug_renderer_info");
		if (info !== null && /swiftshader|llvmpipe|basic render/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)))) this.setQuality(3);
		this.canvas.addEventListener("webglcontextrestored", () => { this.drawn = []; this.setQuality(this.level); });
		this.labels.className = "labels";
		host.appendChild(this.labels);
		this.pad.className = "walk-pad";
		this.pad.hidden = true;
		this.pad.innerHTML = "<i></i>";
		host.appendChild(this.pad);
		this.bindInput();
		this.bindPad();
	}

	/** 大きさは、描く時にエンジンがキャンバスに合わせる */
	resize(): void {}

	private aspect(): number {
		return this.host.clientWidth / Math.max(this.host.clientHeight, 1);
	}

	private camera(): View {
		if (this.walker !== null) {
			const w = this.walker, c = Math.cos(w.pitch);
			return { eye: [w.x, w.y, 1.6], dir: [Math.sin(w.yaw) * c, Math.cos(w.yaw) * c, Math.sin(w.pitch)], ta: this.aspect() < 1 ? 0.78 : 0.55, near: 0.06, far: 220 };
		}
		const s = Math.sin(this.phi), d: Vec3 = [s * Math.sin(this.theta), -s * Math.cos(this.theta), Math.cos(this.phi)];
		const eye = this.target.map((t, i) => t + d[i] * this.radius) as Vec3;
		return { eye, dir: [-d[0], -d[1], -d[2]], ta: Math.tan(FOV / 2), near: Math.max(0.1, this.radius * 0.02), far: this.radius * 6 + 300 };
	}

	/** 画面の真ん中の床の位置 */
	center(): [number, number] { return [Math.round(this.target[0] * 4) / 4, Math.round(this.target[1] * 4) / 4]; }

	/** 全体が見えるようにする */
	fit(): void {
		if (this.walker !== null) this.walk(false);
		const objs = this.ops.visibleObjects();
		if (objs.length === 0) { this.target = [0, 0, 0]; this.radius = 22; return; }
		this.refresh();
		let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, top = 0;
		const add = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
		for (const e of objs) {
			const p = e.getPosition();
			add(p.x, p.y);
			if (this.isLine(e)) top = Math.max(top, p.z + 1);
			else { const z = e.getSize(), r = Math.hypot(z.x, z.y) / 2; add(p.x - r, p.y - r); add(p.x + r, p.y + r); top = Math.max(top, p.z + z.z, height(this.visuals.get(e)?.shape.parts ?? [])); }
			if (this.isLine(e)) for (const q of this.ops.points(e)) add(q[0], q[1]);
		}
		this.target = [(x0 + x1) / 2, (y0 + y1) / 2, top / 2];
		// 縦長の画面で横に長いモデルは、横から見て縦に収める
		const tall = this.aspect() < 0.8 && x1 - x0 > (y1 - y0) * 1.5;
		if (tall && Math.abs(Math.sin(this.theta)) < 0.7) this.theta = -Math.PI / 2 + 0.25;
		// 四隅（名前の分を足す）が全部入るまで離れる
		const margin = 0.5, th = Math.tan(FOV / 2) * 0.94, tw = th * this.aspect();
		const cs: Vec3[] = [];
		for (const x of [x0 - margin, x1 + margin]) for (const y of [y0 - margin, y1 + margin]) for (const z of [0, top + 0.3]) cs.push([x, y, z]);
		const fits = (r: number): boolean => {
			this.radius = r;
			const { eye, dir: f } = this.camera(), l = Math.hypot(f[0], f[1]) || 1, rt: Vec3 = [f[1] / l, -f[0] / l, 0];
			const up: Vec3 = [rt[1] * f[2], -rt[0] * f[2], rt[0] * f[1] - rt[1] * f[0]];
			return cs.every(c => {
				const d = c.map((v, i) => v - eye[i]), dot = (a: Vec3) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2], z = dot(f);
				return z > 0.5 && Math.abs(dot(rt)) < z * tw && Math.abs(dot(up)) < z * th;
			});
		};
		let lo = 2, hi = 400;
		for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; }
		this.radius = Math.max(9, hi); // 部品が 1 つだけの時も、まわりの床が見える所まで離れる
	}

	// ---- モデルと合わせる ----

	private isLine(e: Entity): boolean {
		const id = this.ops.defOf(e)?.id;
		return id === "conveyor" || id === "delay";
	}

	/** モデルが変わった。画面の物は、次に要る時（描く・指す）に 1 回だけ合わせる。placedOnly ならつなぎの組は前のまま */
	rebuild(placedOnly = false): void {
		this.stale = true;
		if (!placedOnly) this.links = null;
		for (const ent of this.selection) if (ent.isDead()) this.selection.delete(ent);
	}

	/** 変わった部品だけを直す */
	private refresh(): void {
		if (!this.stale) return;
		this.stale = false;
		const alive = new Set<Entity>(), moved = new Set<Entity>(), gone: Body[] = [];
		let shapes = false;
		for (const ent of this.ops.visibleObjects()) {
			alive.add(ent);
			const def = this.ops.defOf(ent)!;
			const size = ent.getSize();
			const pts = this.isLine(ent) ? this.ops.points(ent) : [];
			const p0 = ent.getPosition();
			const local = pts.map(p => [p[0] - p0.x, p[1] - p0.y] as [number, number]);
			const cad = pts.length < 2 ? this.ops.shapeOf(ent) : null;
			const key = `${def.id}|${size.x},${size.y},${size.z}|${local.join()}|${cad === null ? "" : this.ops.shapeName(ent)}`;
			let v = this.visuals.get(ent);
			if (v === undefined || v.key !== key) {
				const shape = cad !== null ? buildCad(cad, size.x, size.y, size.z, ["processor", "entproc", "combine", "pack", "unpack", "assemble"].includes(def.id)) : pts.length < 2 ? buildShape(def.id, size.x, size.y, size.z, def.color)
					: def.id === "conveyor" ? buildConveyor(local, size.y, size.z) : buildPath(local);
				if (v?.body) gone.push(v.body);
				v = { shape, thing: { id: v?.thing.id ?? this.nextId++, parts: shape.parts, rev: 0 }, p: [NaN, 0, 0], rz: 0, size: [size.x, size.y, size.z], label: v?.label ?? new Label(this.labels), body: null, key };
				this.visuals.set(ent, v);
				shapes = true;
			}
			v.label.name(ent.getName());
			const rz = pts.length >= 2 ? 0 : ent.getOrientation().z;  // コンベヤは点がもう回っている
			if (v.p[0] === p0.x && v.p[1] === p0.y && v.rz === rz) continue;
			moved.add(ent);
			v.p = [p0.x, p0.y, 0];
			v.rz = rz;
			if (v.body !== null) gone.push(v.body);
			v.body = makeBody({ name: ent.getName(), p: v.p, r: [0, 0, rz * 180 / Math.PI], parts: v.shape.pick, body: "fix" });
		}
		for (const [ent, v] of this.visuals) {
			if (alive.has(ent)) continue;
			v.label.remove();
			if (v.body !== null) gone.push(v.body);
			this.visuals.delete(ent);
			this.selection.delete(ent);
			shapes = true;
		}
		if (shapes) this.renderer.freeMeshes(new Set([...this.visuals.values()].flatMap(v => v.shape.parts.flatMap(p => [p.mesh ?? [], p.skin ?? []].flat()))));
		if (moved.size > 0 || gone.length > 0) {
			this.updateBodies(moved, gone);
			this.updateHall();
			this.crowd = null;
			this.walls = null;
		}
		this.updateLinks(moved);
	}

	/** 指す判定の世界を、動いた部品の分だけ直す */
	private updateBodies(moved: Set<Entity>, gone: Body[]): void {
		const all = gone.length > 50;    // 1 つずつ外すより、作り直した方が速い
		if (all) { this.world = new Physics(0); this.owner.clear(); }
		else for (const b of gone) { this.world.remove(b); this.owner.delete(b); }
		for (const ent of all ? this.visuals.keys() : moved) {
			const body = this.visuals.get(ent)!.body;
			if (body === null) continue;
			this.world.add(body);
			this.owner.set(body, ent);
		}
	}

	/** 建物の広さを、部品がみな入るように合わせる */
	private updateHall(): void {
		let x0 = -9, x1 = 9, y0 = -5, y1 = 5;
		for (const { body: b } of this.visuals.values()) {
			if (b === null) continue;
			x0 = Math.min(x0, b.lo[0]); x1 = Math.max(x1, b.hi[0]); y0 = Math.min(y0, b.lo[1]); y1 = Math.max(y1, b.hi[1]);
		}
		const g = (v: number, up: boolean) => (up ? Math.ceil(v / 2) : Math.floor(v / 2)) * 2 + (up ? 4 : -4);
		const r = [g(x0, false), g(y0, false), g(x1, true), g(y1, true)] as const;
		if (r.join() !== this.hallKey) { this.hallKey = r.join(); this.hall = hallItems(...r); this.bounds = [...r]; }
	}

	/** つなぎの線。組が前のままなら、端の動いた線だけを引き直す */
	private updateLinks(moved: Set<Entity>): void {
		const fresh = this.links === null;
		this.links ??= this.ops.links().map(([a, b]) => ({ a, b, items: [] }));
		for (const l of this.links) if (fresh || moved.has(l.a) || moved.has(l.b)) l.items = this.linkLine(l.a, l.b);
		if (fresh || moved.size > 0) this.linkItems = this.links.flatMap(l => l.items);
	}

	private linkLine(a: Entity, b: Entity): DrawItem[] {
		const pa = this.portPos(a, true, this.portPos(b, false)), pb = this.portPos(b, false, pa);
		// くっついている部品どうしは、短い矢印だけにする
		const d = [pb[0] - pa[0], pb[1] - pa[1]], l = Math.hypot(...d);
		if (l >= 0.5) return this.line(pa, pb, "#20262c", true);
		const u = l > 0.05 ? [d[0] / l, d[1] / l] : [1, 0], m = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
		return this.line([m[0] - u[0] * 0.25, m[1] - u[1] * 0.25, pa[2]], [m[0] + u[0] * 0.25, m[1] + u[1] * 0.25, pa[2]], "#20262c", true);
	}

	/** 歩く時にぶつかる物（歩き出してから作る） */
	private obstacles(): Physics {
		if (this.walls !== null) return this.walls;
		this.walls = new Physics(0);
		for (const [ent, v] of this.visuals) {
			// 大きな CAD の形（建屋・ラインの全体など）は、箱でふさがずに中を歩けるようにする
			if (v.body !== null && (this.ops.defOf(ent)?.id !== "shape" || Math.min(v.size[0], v.size[1]) < 3)) this.walls.add(v.body);
		}
		return this.walls;
	}
	private bounds: [number, number, number, number] = [-12, -8, 12, 8];

	/** 線 1 本（細い棒と、先の矢印、送る口の赤い印） */
	private line(a: Vec3, b: Vec3, c: string, marks: boolean): DrawItem[] {
		const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d);
		if (l < 1e-4) return [];
		const w = 0.035, q = quatFromEuler([0, -Math.asin(d[2] / l) * 180 / Math.PI, Math.atan2(d[1], d[0]) * 180 / Math.PI]);
		const parts: Part[] = [{ k: "box", s: [l, w, w], c, m: "plain", b: 0, ns: true }];
		if (marks) {
			parts.push({ k: "cone", s: [0.2, 0.2, 0.3], at: [l / 2 - 0.15, 0, 0], r: [0, 90, 0], c, m: "plain", ns: true });
			parts.push({ k: "ball", s: [0.13, 0.13, 0.13], at: [-l / 2, 0, 0], c: "#d03030", m: "plain", ns: true });
		}
		return [{ e: { parts, rev: 0 }, p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], q }];
	}

	/** つなぎの端の位置（送る側は右の端、受ける側は左の端）。相手 to があれば、広い台では相手の正面に寄せる */
	private portPos(e: Entity, isOut: boolean, to?: Vec3): Vec3 {
		const ent = e as DisplayEntity, v = this.visuals.get(e);
		const pts = this.isLine(e) ? this.ops.points(ent) : [];
		const h = Math.max(v?.shape.top ?? ent.getSize().z, 0.1) + 0.12;
		if (pts.length >= 2) {
			const p = isOut ? pts[pts.length - 1] : pts[0];
			return [p[0], p[1], h];
		}
		const p = ent.getPosition(), rz = ent.getOrientation().z, s = ent.getSize(), c = Math.cos(rz), n = Math.sin(rz);
		const dx = (isOut ? 1 : -1) * s.x / 2, lim = Math.max(0, s.y / 2 - 0.5);
		const dy = to === undefined ? 0 : clamp(-(to[0] - p.x) * n + (to[1] - p.y) * c, -lim, lim);
		return [p.x + dx * c - dy * n, p.y + dx * n + dy * c, h];
	}

	setSelection(ents: Entity[]): void {
		this.selection = new Set(ents);
		this.onSelect([...this.selection]);
	}

	/** 描くたびに: 品物の位置と、作業台のランプの色 */
	syncDynamic(simTime: number, running: boolean): void {
		this.refresh();
		const active = this.ops.engine.state !== "idle";
		const ents = this.ops.engine.displayEntities();
		for (const e of ents) {
			try { e.updateGraphics(simTime); } catch { /* 描く前の計算の誤りは描画を止めない */ }
		}
		const alive = new Set<Entity>();
		if (active) {
			for (const e of ents) {
				if (!e.isGenerated() || clsName(e) !== "SimEntity") continue;
				if (!e.getShow(simTime)) continue;
				alive.add(e);
				const s = e.getSize(), key = `${s.x},${s.y},${s.z}`;
				let m = this.items.get(e);
				if (m === undefined || m.key !== key) {
					const id = this.nextId++;
					m = { thing: { id, parts: buildItem(s.x, s.y, s.z, id), rev: 0 }, p: [0, 0, 0], rz: 0, key };
					this.items.set(e, m);
				}
				// 位置合わせ（Alignment）の点が Position にある。形は箱の中心が原点なので直す
				const p = e.getGlobalPosition(), al = e.getAlignment();
				m.p = [p.x - al.x * s.x, p.y - al.y * s.y, p.z - al.z * s.z];
				m.rz = e.getOrientation().z;
			}
		}
		for (const e of this.items.keys())
			if (!alive.has(e)) this.items.delete(e);
		for (const [ent, v] of this.visuals) {
			const id = this.ops.defOf(ent)?.id;
			if (active && id === "queue") {
				// キューの品物は、FlexSim のように台の上に並べる（出口の側から詰め、いっぱいなら上に積む）
				const list = out(ent, "QueueList", simTime);
				if (!Array.isArray(list)) continue;
				const cell = 0.6, cols = Math.max(1, Math.floor(v.size[0] / cell)), rows = Math.max(1, Math.floor(v.size[1] / cell));
				const c = Math.cos(v.rz), s = Math.sin(v.rz);
				list.forEach((it: DisplayEntity, i: number) => {
					const m = this.items.get(it);
					if (m === undefined) return;
					const k = i % (cols * rows), h = it.getSize().z;
					const lx = v.size[0] / 2 - cell / 2 - (k % cols) * cell, ly = (Math.floor(k / cols) - (rows - 1) / 2) * cell;
					m.p = [v.p[0] + lx * c - ly * s, v.p[1] + lx * s + ly * c, v.shape.top + h / 2 + Math.floor(i / (cols * rows)) * h];
					m.rz = v.rz;
				});
				v.label.count(list.length);
			}
			else if (active && id !== "conveyor" && id !== "delay" && id !== "sink") {
				// 処理中の品物（出力 obj）は、部品の上に載せる（JaamSim のモデルは処理の位置が床の高さのことが多い）
				const it = out(ent, "obj", simTime);
				const m = it instanceof DisplayEntity ? this.items.get(it) : undefined;
				if (m !== undefined) m.p = [v.p[0], v.p[1], v.shape.top + (it as DisplayEntity).getSize().z / 2 + 0.005];
			}
			if (v.shape.lamp !== undefined) {
				const st = active ? (ent as unknown as { getPresentState?(t: number): string }).getPresentState?.(simTime) ?? "" : "";
				const color = STATE_COLORS[st] ?? "#6c7176";
				if (v.shape.lamp.c !== color) { v.shape.lamp.c = color; v.thing.rev++; }
			}
		}
		void running;
	}

	render(): void {
		this.refresh();
		const now = performance.now(), dt = clamp((now - this.lastFrame) / 1000, 0, 0.05);
		// 遅い PC では、細かさを 1 段ずつ下げる（続けて描いたコマの間だけを見る。タブを離れていた間は数えない）
		if (!this.idle && now - this.lastFrame < 5000) {
			this.slow = Math.max(0, this.slow + (now - this.lastFrame > 200 ? 20 : now - this.lastFrame > 28 ? 1 : -0.6));
			if (this.slow > 50 && this.level < QUALITY.length - 1) this.setQuality(this.level + 1);
		}
		this.lastFrame = now;
		if (this.host.clientWidth < 2 || this.host.clientHeight < 2) return;  // ほかのタブを見ている
		if (this.walker !== null) this.stepWalk(dt);
		const walking = this.walker !== null;
		const list: DrawItem[] = [this.hall.floor];
		if (walking) list.push(this.hall.shell);
		else list.push(...this.linkItems, ...this.rubber);
		for (const [ent, v] of this.visuals) list.push({ e: v.thing, p: v.p, q: turnZ(v.rz), sel: !walking && this.selection.has(ent) });
		for (const m of this.items.values()) list.push({ e: m.thing, p: m.p, q: turnZ(m.rz) });
		const cam = this.camera();
		const focus: Vec3 = walking ? [cam.eye[0] + cam.dir[0] * 9, cam.eye[1] + cam.dir[1] * 9, 0] : this.target;
		// 何も変わっていなければ描かない（止まっている間も描き続けると、ノート PC の電池と熱の無駄になる）
		const seen: unknown[] = [this.renderer.scale, this.level, this.host.clientWidth, this.host.clientHeight, devicePixelRatio, walking, this.light, ...cam.eye, ...cam.dir];
		for (const it of list) seen.push(it.e, it.e.parts, it.sel, ...it.p, ...it.q);
		for (const v of this.visuals.values()) seen.push(v.shape.lamp?.c, v.label.text);
		const same = seen.length === this.drawn.length && seen.every((x, k) => x === this.drawn[k]);
		this.settle = same ? this.settle - 1 : QUALITY[this.level].grow === 0 ? 0 : SETTLE;
		this.idle = same && this.settle < 0;
		if (this.idle) return;
		this.drawn = seen;
		this.renderer.draw(list, cam, { sky: LIGHTS[this.light], range: walking ? 16 : clamp(this.radius * 0.95, 9, 90), fog: walking ? 0.002 : 0 }, { focus });
		this.placeLabels(cam);
	}

	/** 斜め上から全体を写した絵（data: の文字列）。名札も入れる。見ている所や、選んだ物は変えない */
	picture(width = 1600, height = 900): string {
		const { theta, phi, radius, target, walker, slow, light } = this, chosen = [...this.selection], css = this.host.style.cssText;
		// ほかのタブを見ている間も描けるよう、見えない所に広げる。終わりまで一息に進むので、画面には映らない
		this.host.style.cssText = `display: block; position: fixed; left: -20000px; top: 0; width: ${width}px; height: ${height}px`;
		this.walker = null;
		this.light = "factory"; // 報告書の絵は、いつも同じ明るさにする
		this.selection.clear();
		try {
			[this.theta, this.phi] = [0.6, 0.95];
			this.fit();
			this.drawn = [];
			// 影や灯りは、続けて描くほどきれいになる。描き終わりを毎回待って、遅い PC でも長く止めない
			const { gl } = this.renderer, wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
			for (let i = 0, t0 = performance.now(); i < SETTLE && performance.now() - t0 < 800; i++) { this.render(); wait(); }
			const out = document.createElement("canvas"), box = this.host.getBoundingClientRect();
			[out.width, out.height] = [width, height];
			const g = out.getContext("2d")!;
			g.drawImage(this.canvas, 0, 0, width, height);
			for (const v of this.visuals.values()) v.label.draw(g, box.left, box.top);
			return out.toDataURL("image/jpeg", 0.9);
		}
		finally {
			this.host.style.cssText = css;
			[this.theta, this.phi, this.radius, this.target, this.walker, this.slow, this.light] = [theta, phi, radius, target, walker, slow, light];
			for (const e of chosen) this.selection.add(e);
			this.drawn = [];
			this.lastFrame = performance.now();
		}
	}

	private setQuality(level: number): void {
		this.level = level;
		this.slow = 0;
		this.renderer.scale = Math.min(devicePixelRatio || 1, QUALITY[level].scale);
		this.renderer.setQuality(QUALITY[level]);
	}

	/** 部品の、near の向きのすぐ外の床 */
	private beside(v: Visual, near: number[]): [number, number] {
		const c = Math.cos(v.rz), s = Math.sin(v.rz), ax = Math.abs(near[0] * c + near[1] * s), ay = Math.abs(near[1] * c - near[0] * s);
		const edge = Math.min(v.size[0] / 2 / Math.max(ax, 1e-6), v.size[1] / 2 / Math.max(ay, 1e-6)) + 0.35;
		return [v.p[0] + near[0] * edge, v.p[1] + near[1] * edge];
	}

	private placeLabels(cam: View): void {
		const w = this.host.clientWidth, h = this.host.clientHeight;
		// 上から見る時は、部品の手前（見ている側）の床に置く
		const flat = Math.hypot(cam.dir[0], cam.dir[1]), turn = flat > 1e-3 ? Math.round(Math.atan2(-cam.dir[1], -cam.dir[0]) * 18 / Math.PI) : -9;
		const near = [Math.cos(turn * Math.PI / 18), Math.sin(turn * Math.PI / 18)];
		if (this.crowd === null || this.crowd.turn !== turn) { // 手前の床がほかの部品に掛かる時は、部品の上に出す（向きを 10 度ごとに見直す）
			this.crowd ??= { turn, floor: new FloorMap(this.visuals.values()) };
			this.crowd.turn = turn;
			for (const v of this.visuals.values()) v.label.onTop = this.crowd.floor.taken(v, ...this.beside(v, near));
		}
		const walking = this.walker !== null, scale = h / (2 * (cam.ta ?? Math.tan(FOV / 2)));
		const labels: Label[] = [], wishes: Wish[] = [];
		for (const [ent, v] of this.visuals) {
			const at: Vec3 = walking ? [v.p[0], v.p[1], Math.max(v.shape.top + 0.75, 1.2)]
				: v.label.onTop ? [v.p[0], v.p[1], v.shape.top + 0.3] : [...this.beside(v, near), 0];
			const away = Math.hypot(at[0] - cam.eye[0], at[1] - cam.eye[1], at[2] - cam.eye[2]);
			// 部品が点のように小さい間は、名札で埋まるだけなので出さない（選んだ物は出す）
			const tiny = Math.max(v.size[0], v.size[1]) * scale / away < TINY && !this.selection.has(ent);
			const q = tiny || (walking && away > 14) ? null : this.renderer.project(at);
			if (q === null || q[0] < -80 || q[0] > w + 80 || q[1] < -20 || q[1] > h + 20) { v.label.show(null); continue; }
			labels.push(v.label);
			wishes.push({ at: q, size: v.label.size, rank: this.selection.has(ent) ? 0 : away, shown: v.label.visible });
		}
		keepApart(wishes).forEach((keep, i) => labels[i].show(keep ? wishes[i].at : null));
	}

	// ---- 歩く ----

	get daylight(): LightName { return this.light; }
	set daylight(name: LightName) { this.light = name in LIGHTS ? name : "factory"; }

	get walking(): boolean { return this.walker !== null; }

	walk(on: boolean): void {
		if (on === this.walking) return;
		if (on) {
			// 手前の通路から、モデルの真ん中を向いて始める
			const [x0, y0] = this.bounds, x = clamp(this.target[0], x0 + 2, this.bounds[2] - 2), y = y0 + 1.6;
			this.walker = { x, y, yaw: 0, pitch: -0.08 };
			this.setSelection([]);
			this.canvas.focus({ preventScroll: true });
		}
		else this.walker = null;
		this.stick = [0, 0];
		this.pad.hidden = !on || !matchMedia("(pointer: coarse)").matches;
		this.onWalk(on);
	}

	private stepWalk(dt: number): void {
		const w = this.walker!, k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
		let f = k("w", "arrowup") - k("s", "arrowdown") + this.stick[1], r = k("d", "arrowright") - k("a", "arrowleft") + this.stick[0];
		const l = Math.hypot(f, r);
		if (l < 0.05) return;
		if (l > 1) { f /= l; r /= l; }
		const v = 2.4 * dt, s = Math.sin(w.yaw), c = Math.cos(w.yaw);
		let dx = (s * f + c * r) * v, dy = (c * f - s * r) * v;
		// 部品にぶつかったら、面に沿ってすべる
		for (let i = 0; i < 3; i++) {
			const d = Math.hypot(dx, dy);
			if (d < 1e-6) break;
			let hit: Vec3 | null = null;
			for (const [ox, h] of [[0, 0.3], [0.22, 0.6], [-0.22, 0.6], [0, 1.1]]) {
				const q = this.obstacles().ray([w.x - dy / d * ox, w.y + dx / d * ox, h], [dx / d, dy / d, 0], 0.3 + d);
				if (q !== null) { hit = q.normal; break; }
			}
			if (hit === null) break;
			const n = Math.hypot(hit[0], hit[1]) || 1, nx = hit[0] / n, ny = hit[1] / n, into = dx * nx + dy * ny;
			if (into >= 0) break;
			dx -= nx * into; dy -= ny * into;
			if (i === 2) { dx = 0; dy = 0; }
		}
		const [x0, y0, x1, y1] = this.bounds;
		w.x = clamp(w.x + dx, x0 + 0.5, x1 - 0.5);
		w.y = clamp(w.y + dy, y0 + 0.5, y1 - 0.5);
	}

	private bindPad(): void {
		const knob = this.pad.firstElementChild as HTMLElement;
		const set = (ev: PointerEvent | null) => {
			let x = 0, y = 0;
			if (ev !== null) {
				const r = this.pad.getBoundingClientRect();
				x = (ev.clientX - r.left) / r.width * 2 - 1; y = (ev.clientY - r.top) / r.height * 2 - 1;
				const l = Math.max(1, Math.hypot(x, y)); x /= l; y /= l;
			}
			this.stick = [x, -y];
			knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
		};
		let id: number | null = null;
		this.pad.addEventListener("pointerdown", ev => { id = ev.pointerId; this.pad.setPointerCapture(id); set(ev); ev.preventDefault(); });
		this.pad.addEventListener("pointermove", ev => { if (ev.pointerId === id) set(ev); });
		for (const n of ["pointerup", "pointercancel"] as const) this.pad.addEventListener(n, () => { id = null; set(null); });
	}

	// ---- 操作 ----

	private ray(ev: { clientX: number; clientY: number }): { origin: Vec3; direction: Vec3 } | null {
		const r = this.canvas.getBoundingClientRect();
		return this.renderer.ray(ev.clientX - r.left, ev.clientY - r.top);
	}

	/** 画面の点の下の床の位置（JaamSim の x, y） */
	floorAt(ev: { clientX: number; clientY: number }): [number, number] | null {
		const ray = this.ray(ev);
		if (ray === null || ray.direction[2] > -1e-4) return null;
		const { origin: o, direction: d } = ray;
		const t = -o[2] / d[2];
		return [o[0] + d[0] * t, o[1] + d[1] * t];
	}

	pick(ev: { clientX: number; clientY: number }): Entity | null {
		this.refresh();
		const ray = this.ray(ev), hit = ray && this.world.ray(ray.origin, ray.direction, 5000);
		return hit === null ? null : this.owner.get(hit.body) ?? null;
	}

	private bindInput(): void {
		const el = this.canvas;
		el.tabIndex = 0;
		let mode: "none" | "pan" | "rotate" | "move" | "link" | "unlink" | "look" = "none";
		let last = { x: 0, y: 0 };
		let start = { x: 0, y: 0 };
		let dragEnt: Entity | null = null;
		let grab: [number, number] = [0, 0];
		let moved = false;
		const fingers = new Map<number, { x: number; y: number }>();
		let pinch: { x: number; y: number; d: number } | null = null;

		window.addEventListener("keydown", ev => {
			if ((ev.target as HTMLElement).closest("input, textarea, select")) return;
			if (ev.ctrlKey || ev.metaKey) return;
			this.keys.add(ev.key.toLowerCase());
			if (this.walking) {
				if (ev.key === "Escape") this.walk(false);
				if (ev.key.startsWith("Arrow")) ev.preventDefault();
				return;
			}
			if (ev.key === "Delete" || ev.key === "Backspace") {
				this.ops.engine.batch(() => { for (const e of this.selection) this.ops.remove(e); });
				this.setSelection([]);
			}
		});
		window.addEventListener("keyup", ev => this.keys.delete(ev.key.toLowerCase()));
		window.addEventListener("blur", () => this.keys.clear());

		el.addEventListener("contextmenu", ev => ev.preventDefault());
		el.addEventListener("pointerdown", ev => {
			el.focus({ preventScroll: true });
			try { el.setPointerCapture(ev.pointerId); } catch { /* もう離れている */ }
			if (ev.pointerType === "touch") {
				fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
				if (fingers.size > 1) { mode = "none"; dragEnt = null; pinch = null; return; }
			}
			last = start = { x: ev.clientX, y: ev.clientY };
			moved = false;
			if (this.walking) { mode = "look"; return; }
			if (ev.button === 2 || (ev.button === 0 && ev.altKey)) { mode = "rotate"; return; }
			if (ev.button === 1) { mode = "pan"; return; }
			const hit = this.pick(ev);
			if (hit !== null && (this.keys.has("a") || this.keys.has("q"))) {
				mode = this.keys.has("a") ? "link" : "unlink";
				dragEnt = hit;
				return;
			}
			if (hit !== null) {
				if (ev.ctrlKey || ev.shiftKey) {
					const s = new Set(this.selection);
					if (s.has(hit)) s.delete(hit); else s.add(hit);
					this.setSelection([...s]);
				}
				else if (!this.selection.has(hit)) this.setSelection([hit]);
				mode = "move";
				dragEnt = hit;
				const f = this.floorAt(ev);
				const p = this.ops.position(hit);
				grab = f === null ? [0, 0] : [f[0] - p[0], f[1] - p[1]];
				return;
			}
			mode = "pan";
		});
		el.addEventListener("pointermove", ev => {
			if (fingers.has(ev.pointerId)) fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
			if (fingers.size > 1) {
				if (this.walking) return;
				const [a, b] = [...fingers.values()], now = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
				if (pinch !== null) {
					this.theta -= (now.x - pinch.x) * 0.006;
					this.phi = clamp(this.phi - (now.y - pinch.y) * 0.006, 0.05, 1.5);
					this.radius = clamp(this.radius * pinch.d / now.d, 2, 400);
				}
				pinch = now;
				return;
			}
			const dx = ev.clientX - last.x, dy = ev.clientY - last.y;
			last = { x: ev.clientX, y: ev.clientY };
			if (Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > 3) moved = true;
			if (mode === "look" && this.walker !== null) {
				const k = ev.pointerType === "touch" ? 0.0052 : 0.0035;
				this.walker.yaw -= dx * k;
				this.walker.pitch = clamp(this.walker.pitch + dy * k, -1.2, 1.1);
			}
			else if (mode === "rotate") {
				this.theta -= dx * 0.006;
				this.phi = clamp(this.phi - dy * 0.006, 0.05, 1.5);
			}
			else if (mode === "pan") {
				// 床をつかんで動かす感じ（右へドラッグすると床が右へ、下へドラッグすると手前へ）
				const scale = this.radius * 0.0016, c = Math.cos(this.theta), s = Math.sin(this.theta);
				const r = -dx * scale, f = dy * scale / Math.cos(Math.min(this.phi, 1.2));
				this.target = [this.target[0] + c * r - s * f, this.target[1] + s * r + c * f, this.target[2]];
			}
			else if (mode === "move" && dragEnt !== null && moved) {
				const f = this.floorAt(ev);
				if (f === null) return;
				const snap = (v: number) => Math.round(v * 4) / 4;  // 0.25 m ごと
				const nx = snap(f[0] - grab[0]), ny = snap(f[1] - grab[1]);
				const [ox, oy] = this.ops.position(dragEnt);
				if (nx === ox && ny === oy) return;
				this.ops.engine.batch(() => {
					for (const e of this.selection) {
						const [x, y] = this.ops.position(e);
						this.ops.move(e, x + nx - ox, y + ny - oy);
					}
				});
			}
			else if ((mode === "link" || mode === "unlink") && dragEnt !== null) {
				const f = this.floorAt(ev);
				if (f === null) return;
				const a = this.portPos(dragEnt, true);
				this.rubber = this.line(a, [f[0], f[1], a[2]], mode === "link" ? "#1f6fb2" : "#c03030", false);
			}
		});
		const end = (ev: PointerEvent) => {
			const many = fingers.size > 1;
			fingers.delete(ev.pointerId);
			pinch = null;
			if (many) { mode = "none"; return; }
			if (ev.type === "pointerup" && (mode === "link" || mode === "unlink") && dragEnt !== null) {
				const to = this.pick(ev);
				if (to !== null && to !== dragEnt) {
					if (mode === "link") {
						const msg = this.ops.connect(dragEnt, to);
						if (msg) this.onMessage(msg);
					}
					else {
						this.ops.disconnect(dragEnt, to);
						this.ops.disconnect(to, dragEnt);
					}
				}
			}
			this.rubber = [];
			if (mode === "pan" && !moved && ev.button === 0) this.setSelection([]);
			if (mode === "rotate" && !moved && ev.button === 2) {
				const hit = this.pick(ev);
				if (hit !== null && !this.selection.has(hit)) this.setSelection([hit]);
				this.onContextMenu(hit, ev.clientX, ev.clientY);
			}
			if (mode === "move" && moved) this.ops.engine.changed();
			mode = "none";
			dragEnt = null;
		};
		el.addEventListener("pointerup", end);
		el.addEventListener("pointercancel", end);
		el.addEventListener("dblclick", ev => {
			if (this.walking) return;
			const hit = this.pick(ev);
			if (hit !== null) this.onDoubleClick(hit);
		});
		el.addEventListener("wheel", ev => {
			ev.preventDefault();
			if (this.walking) return;
			// カーソルの下に向かって寄る
			const f = this.floorAt(ev);
			const nr = clamp(this.radius * Math.exp(ev.deltaY * 0.0012), 2, 400);
			if (f !== null) {
				const k = 1 - nr / this.radius;
				this.target = [this.target[0] + (f[0] - this.target[0]) * k, this.target[1] + (f[1] - this.target[1]) * k, this.target[2] * Math.min(1, 1 - k)];
			}
			this.radius = nr;
		}, { passive: false });

		// ライブラリから落とす
		this.host.addEventListener("dragover", ev => { ev.preventDefault(); ev.dataTransfer!.dropEffect = "copy"; });
		this.host.addEventListener("drop", ev => {
			ev.preventDefault();
			const id = ev.dataTransfer!.getData("text/x-jsim-object");
			const f = this.floorAt(ev), files = [...ev.dataTransfer!.files];
			if (files.length > 0) { this.onDropFiles(files, f?.[0] ?? this.target[0], f?.[1] ?? this.target[1]); return; }
			if (id && f !== null) this.onDrop(id, Math.round(f[0] * 4) / 4, Math.round(f[1] * 4) / 4);
		});
	}

	getEntityAt(ev: MouseEvent): Entity | null {
		return this.pick(ev);
	}
}

export type { DisplayEntity };
