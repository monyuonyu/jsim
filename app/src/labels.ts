/* 部品の名札と、名札を置く床が空いているかを調べる地図 */

/** 名札 1 枚。前と同じ値は画面に書かない（書くたびにブラウザーが並びを計算し直すので） */
export class Label {
	/** 手前の床がふさがっていて、部品の上に出す */
	onTop = false;
	private readonly el = document.createElement("div");
	private readonly title = document.createTextNode("");
	private readonly badge = document.createElement("b");
	private at = "";
	private measured: [number, number] | null = null;
	visible = true;

	constructor(host: HTMLElement) {
		this.el.className = "obj-label";
		this.el.append(this.title, this.badge);
		host.append(this.el);
	}

	get text(): string { return this.title.data + "\n" + this.badge.textContent; }

	name(text: string): void { if (this.title.data !== text) { this.title.data = text; this.measured = null; } }

	/** 幅と高さ（画素）。文字が変わった時だけ測り直す */
	get size(): readonly [number, number] {
		if (this.measured === null) { this.el.style.display = ""; this.measured = [this.el.offsetWidth, this.el.offsetHeight]; this.el.style.display = this.visible ? "" : "none"; }
		return this.measured;
	}

	/** 中にある品物の数（0 なら出さない） */
	count(n: number): void {
		const text = n > 0 ? String(n) : "";
		if (this.badge.textContent === text) return;
		if (this.badge.textContent!.length !== text.length) this.measured = null;
		this.badge.textContent = text;
	}

	/** 画面の点に出す。null なら隠す */
	show(at: readonly [number, number] | null): void {
		if (this.visible !== (at !== null)) { this.visible = at !== null; this.el.style.display = this.visible ? "" : "none"; }
		if (at === null) return;
		const text = `translate(-50%, -50%) translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px)`;
		if (this.at !== text) this.el.style.transform = this.at = text;
	}

	/** 絵（2D の画面）に描き写す。ox・oy は、画面の左上の点 */
	draw(g: CanvasRenderingContext2D, ox: number, oy: number): void {
		if (!this.visible) return;
		for (const [el, node] of [[this.el, this.title], [this.badge, this.badge.firstChild]] as const) {
			if (node === null || node.textContent === "") continue;
			const r = el.getBoundingClientRect(), s = getComputedStyle(el), range = document.createRange();
			range.selectNodeContents(node);
			const text = range.getBoundingClientRect();
			g.fillStyle = s.backgroundColor;
			g.beginPath();
			g.roundRect(r.left - ox, r.top - oy, r.width, r.height, Math.min(parseFloat(s.borderTopLeftRadius) || 0, r.height / 2));
			g.fill();
			g.fillStyle = s.color;
			g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
			g.textBaseline = "middle";
			g.fillText(node.textContent!, text.left - ox, (text.top + text.bottom) / 2 - oy);
		}
	}

	remove(): void { this.el.remove(); }
}

/** 出したい名札。at は画面の点、rank は小さいほど先に出す（カメラからの遠さ） */
export interface Wish { readonly at: readonly [number, number]; readonly size: readonly [number, number]; readonly rank: number; readonly shown: boolean }

/** 名札どうしが重なってよい幅（画素）と、一度隠した名札を戻すのに要る余り（点いたり消えたりさせない） */
const LAP = 4, ROOM = 5;

/** 重なった名札は、手前の物だけを残す。出してよいかを、渡した順に返す */
export function keepApart(wishes: readonly Wish[]): boolean[] {
	const keep = wishes.map(() => false), placed: Wish[] = [];
	for (const i of wishes.map((_, i) => i).sort((a, b) => wishes[a].rank - wishes[b].rank)) {
		const a = wishes[i], slack = a.shown ? LAP : LAP - ROOM;
		keep[i] = placed.every(b => [0, 1].some(k => (a.size[k] + b.size[k]) / 2 - Math.abs(a.at[k] - b.at[k]) <= slack));
		if (keep[i]) placed.push(a);
	}
	return keep;
}

/** 床に置いた物。中心・向き・大きさ */
export interface Footprint { readonly p: readonly number[]; readonly rz: number; readonly size: readonly number[] }

/** 物のまわり、名札を避けるすき間（m） */
const GAP = 0.15;
/** ます目の 1 辺（m）。CELLS より多くのますに掛かる大きな物は、ます目に入れずに毎回調べる */
const CELL = 2, CELLS = 400;

/** 床の点が、部品の上（まわりのすき間も含む）にあるか */
export function covers(o: Footprint, x: number, y: number): boolean {
	const c = Math.cos(o.rz), s = Math.sin(o.rz), dx = x - o.p[0], dy = y - o.p[1];
	return Math.abs(dx * c + dy * s) < o.size[0] / 2 + GAP && Math.abs(dy * c - dx * s) < o.size[1] / 2 + GAP;
}

/** 床のどこに何があるかを、ます目で引く */
export class FloorMap {
	private readonly cells = new Map<string, Footprint[]>();
	private readonly large: Footprint[] = [];

	constructor(things: Iterable<Footprint>) {
		for (const o of things) {
			const c = Math.abs(Math.cos(o.rz)), s = Math.abs(Math.sin(o.rz)), w = o.size[0] / 2 + GAP, d = o.size[1] / 2 + GAP;
			const rx = w * c + d * s, ry = w * s + d * c;
			const [x0, x1, y0, y1] = [o.p[0] - rx, o.p[0] + rx, o.p[1] - ry, o.p[1] + ry].map(v => Math.floor(v / CELL));
			if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= CELLS)) { this.large.push(o); continue; }
			for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
				const key = `${x},${y}`, list = this.cells.get(key);
				if (list === undefined) this.cells.set(key, [o]); else list.push(o);
			}
		}
	}

	/** 床の点が、me のほかの物でふさがっているか */
	taken(me: Footprint, x: number, y: number): boolean {
		const hit = (o: Footprint) => o !== me && covers(o, x, y);
		return (this.cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`)?.some(hit) ?? false) || this.large.some(hit);
	}
}
