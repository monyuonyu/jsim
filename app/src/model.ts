/*
 * 画面の操作（置く・つなぐ・動かす・消す・時間の設定）を、JaamSim の部品の入力に直す。
 *
 * FlexSim と JaamSim のつなぎ方の違い:
 * - FlexSim は作業台（Processor）に直接つなげる。JaamSim の Server は前に待ち行列（WaitQueue）が要る。
 *   そこで作業台を置いた時に、見えない待ち行列（名前の後ろに INNER）を一緒に作り、直接つながれた物はそこへ送る。
 *   待ち行列からつないだ時は、その待ち行列を WaitQueue にする。
 */
import { Entity, DisplayEntity, Vec3d, InputAgent, ClassRegistry } from "../../src/jaamsim/internal.ts";
import type { Engine } from "./engine.ts";
import { CATALOG, defByClass, defById, type ObjDef } from "./catalog.ts";
import { t } from "./i18n.ts";
import { Assets } from "./cad/assets.ts";
import type { Shape3D } from "./cad/mesh.ts";

export const INNER = "_in";
const ITEM_NAME = "Box";

export type DistKind = "const" | "exp" | "uniform" | "tri" | "normal" | "lognormal" | "gamma" | "weibull" | "erlang";
export type TimeUnitName = "s" | "min" | "h";

export interface TimeSpec {
	kind: DistKind;
	params: number[];
	unit: TimeUnitName;
	/** 数と分布では表せない設定（式や、ほかの部品の値）。そのままの文字で持つ */
	raw?: string;
}

/** 分布の種類ごとの JaamSim のクラスと、項目（キーワードと画面の名前、時間か） */
export const DISTS: Record<DistKind, { cls: string | null; label: string; params: { key: string; label: string; time: boolean }[] }> = {
	const: { cls: null, label: "Constant", params: [{ key: "", label: "Value", time: true }] },
	exp: { cls: "ExponentialDistribution", label: "Exponential", params: [{ key: "Mean", label: "Mean", time: true }] },
	uniform: { cls: "UniformDistribution", label: "Uniform", params: [{ key: "MinValue", label: "Minimum", time: true }, { key: "MaxValue", label: "Maximum", time: true }] },
	tri: { cls: "TriangularDistribution", label: "Triangular", params: [{ key: "MinValue", label: "Minimum", time: true }, { key: "Mode", label: "Mode", time: true }, { key: "MaxValue", label: "Maximum", time: true }] },
	normal: { cls: "NormalDistribution", label: "Normal", params: [{ key: "Mean", label: "Mean", time: true }, { key: "StandardDeviation", label: "Std. deviation", time: true }] },
	lognormal: { cls: "LogNormalDistribution", label: "Lognormal", params: [{ key: "NormalMean", label: "Normal mean", time: false }, { key: "NormalStandardDeviation", label: "Normal std. dev.", time: false }] },
	gamma: { cls: "GammaDistribution", label: "Gamma", params: [{ key: "Mean", label: "Mean", time: true }, { key: "Shape", label: "Shape", time: false }] },
	weibull: { cls: "WeibullDistribution", label: "Weibull", params: [{ key: "Scale", label: "Scale", time: true }, { key: "Shape", label: "Shape", time: false }] },
	erlang: { cls: "ErlangDistribution", label: "Erlang", params: [{ key: "Mean", label: "Mean", time: true }, { key: "Shape", label: "Shape", time: false }] },
};

export class ModelOps {
	constructor(readonly engine: Engine) {}

	/** 取り込んだ 3D の形 */
	readonly assets = new Assets();

	/** 部品の見た目になっている、取り込んだ形の名前（無ければ null） */
	shapeName(ent: Entity): string | null {
		const m = this.find(this.engine.getInputString(ent, "DisplayModel").replace(/[{}'\s]/g, ""));
		if (m === null || clsName(m) !== "ColladaModel") return null;
		const f = this.engine.getInputString(m, "ColladaFile").replace(/^[\s{']+|[\s}']+$/g, "");
		return f === "" ? null : f.slice(f.lastIndexOf("/") + 1);
	}
	shapeOf(ent: Entity): Shape3D | null {
		const n = this.shapeName(ent);
		return n === null ? null : this.assets.get(n);
	}
	usedShapes(): string[] {
		return this.visibleObjects().map(e => this.shapeName(e)).filter((n): n is string => n !== null);
	}

	/** 部品の見た目を、取り込んだ形にする。大きさも実寸に合わせる */
	setShape(ent: Entity, asset: string): void {
		const s = this.assets.get(asset)!, base = asset.replace(/\.obj$/, "") + "_model";
		let name = base, m = this.find(name);
		for (let i = 2; m !== null && !(clsName(m) === "ColladaModel" && this.engine.getInputString(m, "ColladaFile").includes(asset)); i++) m = this.find(name = `${base}${i}`);
		if (m === null) {
			m = this.engine.define("ColladaModel", name);
			this.engine.setInput(m, "ColladaFile", `'/model/${asset}'`);
		}
		this.engine.setInput(ent, "DisplayModel", m.getName());
		this.engine.setInput(ent, "Size", `${s.size.map(fmt).join(" ")} m`);
		if (this.defOf(ent)?.id === "processor") this.engine.setInput(ent, "ProcessPosition", `0 0 ${fmt(s.size[2])} m`);
		const [x, y] = this.position(ent);
		this.move(ent, x, y);
	}

	/** 取り込んだ形を、設備として置く */
	placeShape(asset: string, x: number, y: number): Entity {
		const base = asset.replace(/\.obj$/, "");
		let name = base;
		for (let i = 2; this.find(name) !== null; i++) name = `${base}-${i}`;
		const ent = this.engine.define("DisplayEntity", name);
		this.engine.setInput(ent, "Alignment", "0 0 -0.5");
		this.setShape(ent, asset);
		this.move(ent, x, y);
		return ent;
	}

	get sm() { return this.engine.sm; }

	find(name: string): Entity | null {
		return this.sm.getNamedEntity(name);
	}

	defOf(ent: Entity): ObjDef | undefined {
		return defByClass(clsName(ent));
	}

	/** 画面に部品として出すもの（一覧にあるクラスで、作業台の内側の待ち行列でないもの） */
	visibleObjects(): DisplayEntity[] {
		return this.engine.displayEntities().filter(e =>
			!e.isGenerated() && this.defOf(e) !== undefined && !this.isInner(e)
			// ただの DisplayEntity（JaamSim のモデルの床の絵など）は、取り込んだ形を持つ物だけ出す
			&& (clsName(e) !== "DisplayEntity" || this.assets.has(this.shapeName(e) ?? "")));
	}

	isInner(e: Entity): boolean {
		return e.getName().endsWith(INNER) && this.find(e.getName().slice(0, -INNER.length)) !== null;
	}

	innerQueue(ent: Entity): Entity | null {
		return this.find(ent.getName() + INNER);
	}

	/** 流れる品物の型（無ければ作る） */
	itemPrototype(): Entity {
		// 利用者が部品に「Box」と名付けていることもあるので、品物（SimEntity）の物だけを使う。無ければ空いた名前で作る
		let name = ITEM_NAME;
		for (let n = 2; ; n++) {
			const e = this.find(name);
			if (e === null || clsName(e) === "SimEntity") break;
			name = ITEM_NAME + n;
		}
		let item = this.find(name);
		if (item === null) {
			item = this.engine.define("SimEntity", name);
			this.engine.setInput(item, "Size", "0.5 0.5 0.4 m");
			this.engine.setInput(item, "Alignment", "0 0 -0.5");
			this.engine.setInput(item, "Position", "0 -1000 0 m");
		}
		return item;
	}

	/** 部品を置く。x, y は床の上の位置（m） */
	place(defId: string, x: number, y: number): Entity {
		const def = defById(defId);
		const base = t(def.label).replace(/\s+/g, "");
		let n = 1;
		while (this.find(base + n) !== null) n++;
		const ent = this.engine.define(def.cls, base + n);
		const e = this.engine;
		e.setInput(ent, "Size", `${def.size.join(" ")} m`);
		switch (def.id) {
			case "source":
				e.setInput(ent, "PrototypeEntity", this.itemPrototype().getName());
				e.setInput(ent, "FirstArrivalTime", "0 s");
				this.setTime(ent, "InterArrivalTime", { kind: "exp", params: [10], unit: "s" });
				break;
			case "queue":
				e.setInput(ent, "MaxPerLine", "4");
				e.setInput(ent, "Spacing", "0.1 m");
				break;
			case "processor": {
				this.setTime(ent, "ServiceTime", { kind: "const", params: [10], unit: "s" });
				const q = this.engine.define("Queue", ent.getName() + INNER);
				e.setInput(q, "Size", "0.6 0.6 0.1 m");
				e.setInput(q, "MaxPerLine", "1");
				e.setInput(ent, "WaitQueue", q.getName());
				e.setInput(ent, "ProcessPosition", `0 0 ${def.size[2]} m`);
				break;
			}
			case "conveyor":
				e.setInput(ent, "TravelTime", "10 s");
				break;
			case "delay":
				this.setTime(ent, "Duration", { kind: "const", params: [5], unit: "s" });
				break;
			case "branch":
				e.setInput(ent, "Choice", "1");
				break;
			case "seize":
			case "release": {
				// 資源が 1 つだけなら、それを使う
				const res = this.visibleObjects().filter(o => this.defOf(o)?.id === "resource");
				if (res.length === 1) e.setInput(ent, "ResourceList", res[0].getName());
				break;
			}
			case "entproc":
			case "combine":
			case "pack":
			case "unpack":
			case "assemble":
				this.setTime(ent, "ServiceTime", { kind: "const", params: [10], unit: "s" });
				break;
		}
		this.move(ent, x, y);
		return ent;
	}

	/** 位置（m、床の上）を変える。作業台の内側の待ち行列とコンベヤの点も一緒に動かす */
	move(ent: Entity, x: number, y: number): void {
		const de = ent as DisplayEntity;
		const e = this.engine;
		const def = this.defOf(ent)!;
		if (def.id === "conveyor" || def.id === "delay") {
			const half = def.size[0] / 2;
			const old = this.points(de);
			let pts: [number, number][];
			if (old.length >= 2) {
				const c = old.reduce((a, p) => [a[0] + p[0] / old.length, a[1] + p[1] / old.length], [0, 0]);
				pts = old.map(p => [p[0] - c[0] + x, p[1] - c[1] + y]);
			}
			else
				pts = [[x - half, y], [x + half, y]];
			// コンベヤは品物がベルトの上を通るように、点の高さをベルトの高さにする
			const z = def.id === "conveyor" ? def.size[2] : 0;
			e.setInput(ent, "Points", pts.map(p => `{ ${fmt(p[0])} ${fmt(p[1])} ${fmt(z)} m }`).join(" "));
		}
		e.setInput(ent, "Position", `${fmt(x)} ${fmt(y)} 0.0 m`);
		const q = def.id === "processor" ? this.innerQueue(ent) : null;
		if (q !== null) {
			// 内側の待ち行列は、作業台の入口の側（向きに合わせて回す）
			const rz = de.getOrientation().z, d = -def.size[0] / 2 - 0.4;
			e.setInput(q, "Position", `${fmt(x + d * Math.cos(rz))} ${fmt(y + d * Math.sin(rz))} 0.0 m`);
		}
	}

	/** 向き（度、床の上で左回り） */
	rotation(ent: Entity): number {
		return Math.round((ent as DisplayEntity).getOrientation().z * 180 / Math.PI * 1000) / 1000;
	}

	rotate(ent: Entity, deg: number): void {
		const def = this.defOf(ent);
		const norm = ((deg % 360) + 360) % 360;
		if (def?.id === "conveyor" || def?.id === "delay") {
			// コンベヤは点を中心のまわりに回す
			const pts = this.points(ent as DisplayEntity);
			const [cx, cy] = this.position(ent);
			const d = (norm - this.rotation(ent)) * Math.PI / 180;
			const np = pts.map(([x, y]) => [cx + (x - cx) * Math.cos(d) - (y - cy) * Math.sin(d), cy + (x - cx) * Math.sin(d) + (y - cy) * Math.cos(d)]);
			const z = def.id === "conveyor" ? def.size[2] : 0;
			this.engine.setInput(ent, "Points", np.map(p => `{ ${fmt(p[0])} ${fmt(p[1])} ${fmt(z)} m }`).join(" "));
		}
		this.engine.setInput(ent, "Orientation", `0 0 ${fmt(norm)} deg`);
		const [x, y] = this.position(ent);
		if (def?.id !== "conveyor" && def?.id !== "delay") this.move(ent, x, y);
	}

	points(de: DisplayEntity): [number, number][] {
		const pts = (de as unknown as { getPoints(): Vec3d[] | null }).getPoints?.() ?? [];
		return (pts ?? []).map(p => [p.x, p.y]);
	}

	position(ent: Entity): [number, number] {
		const p = (ent as DisplayEntity).getPosition();
		return [p.x, p.y];
	}

	/** つなぐ（a の品物を b へ） */
	connect(a: Entity, b: Entity): string | null {
		const da = this.defOf(a), db = this.defOf(b);
		if (da === undefined || db === undefined) return null;
		if (!da.output) return t("A sink cannot send items.");
		if (a === b) return null;
		if (!db.direct && db.id === "source") return t("A source cannot receive items.");
		// 待ち行列 → 待ち行列から取る部品（作業台・コンバイナなど）: その部品がこの待ち行列から取る
		if (da.id === "queue") {
			if (b.getInput("WaitQueue") !== null) { this.engine.setInput(b, "WaitQueue", a.getName()); return null; }
			if (b.getInput("WaitQueueList") !== null) { this.addToList(b, "WaitQueueList", a); return null; }
			return t("A queue can only be connected to a processor. Put a processor between them.");
		}
		const target = db.direct ? b : this.innerQueue(b);
		if (target === null) {
			if (b.getInput("WaitQueueList") !== null) return t("Put a queue in front of the {0}.", t(db.label));
			return null;
		}
		if (da.list) this.addToList(a, "NextComponentList", target);
		else this.engine.setInput(a, "NextComponent", target.getName());
		return null;
	}

	disconnect(a: Entity, b: Entity): void {
		const db = this.defOf(b);
		if (this.defOf(a)?.id === "queue") {
			if (b.getInput("WaitQueue") !== null && this.engine.getInputString(b, "WaitQueue") === a.getName()) {
				const q = this.innerQueue(b);
				this.engine.setInput(b, "WaitQueue", q !== null ? q.getName() : "");
			}
			if (b.getInput("WaitQueueList") !== null) this.removeFromList(b, "WaitQueueList", a);
			return;
		}
		const target = db?.direct ? b : this.innerQueue(b);
		if (target === null) return;
		if (a.getInput("NextComponentList") !== null) this.removeFromList(a, "NextComponentList", target);
		if (a.getInput("NextComponent") !== null && this.engine.getInputString(a, "NextComponent") === target.getName())
			this.engine.setInput(a, "NextComponent", "");
	}

	private listOf(ent: Entity, key: string): string[] {
		return this.engine.getInputString(ent, key).split(/\s+/).filter(n => n !== "" && n !== "{" && n !== "}");
	}

	private addToList(ent: Entity, key: string, item: Entity): void {
		const l = this.listOf(ent, key);
		if (!l.includes(item.getName())) this.engine.setInput(ent, key, [...l, item.getName()].join(" "));
	}

	private removeFromList(ent: Entity, key: string, item: Entity): void {
		const l = this.listOf(ent, key);
		if (l.includes(item.getName())) this.engine.setInput(ent, key, l.filter(n => n !== item.getName()).join(" "));
	}

	/** 画面に描くつながり [送る側, 受ける側]（両端とも画面に出す部品のものだけ） */
	links(): [Entity, Entity][] {
		const out: [Entity, Entity][] = [];
		const vis = new Set<Entity>(this.visibleObjects());
		const owner = (e: Entity): Entity | null => {
			if (vis.has(e)) return e;
			if (this.isInner(e)) return this.find(e.getName().slice(0, -INNER.length));
			return null;
		};
		const names = (ent: Entity, key: string): Entity[] =>
			this.engine.getInputString(ent, key).split(/\s+/).filter(n => n !== "" && n !== "{" && n !== "}")
				.map(n => this.find(n)).filter((e): e is Entity => e !== null);
		for (const ent of vis) {
			// 送り先（NextComponent・分岐の NextComponentList）
			for (const key of ["NextComponent", "NextComponentList"]) {
				if (ent.getInput(key) === null) continue;
				for (const n of names(ent, key)) {
					const o = owner(n);
					if (o !== null && o !== ent && this.defOf(ent)?.id !== "queue") out.push([ent, o]);
				}
			}
			// 取りに行く待ち行列（WaitQueue・WaitQueueList）は、待ち行列 → この部品
			for (const key of ["WaitQueue", "WaitQueueList"]) {
				if (ent.getInput(key) === null) continue;
				for (const q of names(ent, key)) {
					if (this.isInner(q)) continue;
					if (vis.has(q)) out.push([q, ent]);
				}
			}
		}
		return out;
	}

	/** 写しを作る（設定も写す。つなぎは写さない） */
	duplicate(ent: Entity, dx = 1.5, dy = -1.5): Entity {
		const def = this.defOf(ent)!;
		const [x, y] = this.position(ent);
		const shape = this.shapeName(ent);
		if (def.id === "shape") {
			const c = this.placeShape(shape!, x + dx, y + dy);
			this.engine.setInput(c, "Size", this.engine.getInputString(ent, "Size"));
			this.rotate(c, this.rotation(ent));
			return c;
		}
		const copy = this.place(def.id, x + dx, y + dy);
		if (shape !== null && this.assets.get(shape) !== null) this.setShape(copy, shape);
		for (const p of def.props) {
			if (p.kind === "time") this.copyTime(ent, copy, p.key);
			else {
				const v = this.engine.getInputString(ent, p.key);
				if (v !== "") this.engine.setInput(copy, p.key, v);
			}
		}
		const rot = this.rotation(ent);
		if (rot !== 0) this.rotate(copy, rot);
		return copy;
	}

	/** つなぎを全部外す */
	disconnectAll(ent: Entity): void {
		for (const [a, b] of this.links())
			if (a === ent || b === ent) this.disconnect(a, b);
	}

	/** 消す（内側の待ち行列・分布も一緒に。ほかの部品からの参照も外す） */
	remove(ent: Entity): void {
		const name = ent.getName();
		for (const other of this.visibleObjects()) {
			if (other === ent) continue;
			this.disconnect(other, ent);
		}
		const extra: Entity[] = [];
		const q = this.innerQueue(ent);
		if (q !== null) extra.push(q);
		// 「名前_」で始まっていても、利用者が置いた別の部品は消さない
		const placed = new Set<Entity>(this.visibleObjects());
		for (const e of this.engine.displayEntities())
			if (e.getName().startsWith(name + "_") && !e.isGenerated() && !placed.has(e)) extra.push(e);
		for (const e of new Set(extra)) this.engine.remove(e);
		this.engine.remove(ent);
	}

	rename(ent: Entity, name: string): string | null {
		const old = ent.getName();
		if (name === old || name === "") return null;
		if (!/^[^\s{}"'#.]+$/.test(name)) return t("The name cannot contain spaces or the characters {0}.", "{ } \" ' # .");
		if (this.find(name) !== null) return t("The name is already used.");
		// 付き物（内側の待ち行列・分布）も、新しい名前に合わせる。名前は先に全部決めてから変える
		const placed = new Set<Entity>(this.visibleObjects());
		const helpers = this.engine.displayEntities()
			.filter(e => !placed.has(e) && e.getName().startsWith(old + "_") && !e.isGenerated())
			.map(e => [e, name + e.getName().substring(old.length)] as const);
		InputAgent.applyArgs(ent, "Name", name);
		for (const [h, newName] of helpers) InputAgent.applyArgs(h, "Name", newName);
		this.engine.changed();
		return null;
	}

	// ---- 時間の設定（定数か確率分布） ----

	helperName(ent: Entity, key: string): string {
		return `${ent.getName()}_${key}`;
	}

	getTime(ent: Entity, key: string): TimeSpec {
		const v = this.engine.getInputString(ent, key).trim();
		const m = v.match(/^(-?[\d.eE+-]+)\s*(s|min|h)?$/);
		if (m) return { kind: "const", params: [Number(m[1])], unit: (m[2] as TimeUnitName) ?? "s" };
		const d = this.find(v);
		if (d !== null) {
			for (const [kind, spec] of Object.entries(DISTS)) {
				if (spec.cls !== clsName(d)) continue;
				let unit: TimeUnitName = "s";
				const params = spec.params.map(p => {
					const s = this.engine.getInputString(d, p.key).trim();
					const mm = s.match(/^(-?[\d.eE+-]+)\s*(s|min|h)?$/);
					if (mm && mm[2]) unit = mm[2] as TimeUnitName;
					return mm ? Number(mm[1]) : NaN;
				});
				// 分布の項目が式や別の部品の値なら、分布の名前のまま扱う
				return params.every(Number.isFinite) ? { kind: kind as DistKind, params, unit } : { kind: "const", params: [NaN], unit, raw: v };
			}
		}
		return v === "" ? { kind: "const", params: [0], unit: "s" } : { kind: "const", params: [NaN], unit: "s", raw: v };
	}

	/** 時間の設定を写す。その部品だけの分布に式が入っていれば、分布ごと写す（元を消しても残るように） */
	private copyTime(from: Entity, to: Entity, key: string): void {
		const e = this.engine, spec = this.getTime(from, key), own = this.find(this.helperName(from, key));
		if (spec.raw === undefined || own === null || spec.raw !== own.getName()) { this.setTime(to, key, spec); return; }
		const d = Object.values(DISTS).find(x => x.cls === clsName(own))!, name = this.helperName(to, key), old = this.find(name);
		if (old !== null) { e.setInput(to, key, "0 s"); e.remove(old); }
		const h = e.define(d.cls!, name);
		for (const k of ["UnitType", "Position", "MinValue", "MaxValue", ...d.params.map(p => p.key)]) {
			const v = e.getInputString(own, k);
			if (v !== "") e.setInput(h, k, v);
		}
		e.setInput(to, key, name);
	}

	setTime(ent: Entity, key: string, spec: TimeSpec): void {
		const e = this.engine;
		const hname = this.helperName(ent, key);
		let helper = this.find(hname);
		const def = DISTS[spec.kind];
		if (spec.raw !== undefined) {
			e.setInput(ent, key, spec.raw);
			if (helper !== null && !new RegExp(`(^|[^\\w])${hname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w])`).test(spec.raw)) e.remove(helper);
			return;
		}
		if (def.cls === null) {
			e.setInput(ent, key, `${fmt(spec.params[0])} ${spec.unit}`);
			if (helper !== null) e.remove(helper);
			return;
		}
		if (helper !== null && clsName(helper) !== def.cls) {
			e.setInput(ent, key, "0 s");
			e.remove(helper);
			helper = null;
		}
		if (helper === null) {
			helper = e.define(def.cls, hname);
			e.setInput(helper, "UnitType", "TimeUnit");
			e.setInput(helper, "Position", "0 -1000 0 m");
		}
		def.params.forEach((p, i) => {
			const v = spec.params[i];
			if (Number.isFinite(v))
				e.setInput(helper!, p.key, p.time ? `${fmt(v)} ${spec.unit}` : fmt(v));
		});
		if (spec.kind !== "uniform" && spec.kind !== "tri")
			e.setInput(helper, "MinValue", `0 ${spec.unit}`);  // 時間は負にしない
		e.setInput(ent, key, hname);
	}
}

export function fmt(v: number): string {
	return String(Math.round(v * 1e6) / 1e6);
}

export { CATALOG };

/** JaamSim のクラスの名前（縮めて固めても変わらない、登録の名前） */
export function clsName(e: Entity): string {
	return ClassRegistry.simpleName(e);
}
