/*
 * 部品の 3D の形。プリンエンジンの Part（形・大きさ・位置・色・材質）の並びで作る。
 * 座標は JaamSim と同じ: x 右、y 奥、z 上。原点は床の中心。sx: 長さ、sy: 奥行き、sz: 高さ（m）
 */
import type { Shape3D } from "./cad/mesh.ts";
import type { MaterialName, Part, Vec3 } from "purin-engine";

const FRAME = "#2f5f9a", STEEL = "#aeb4ba", DARK = "#33383e", WHITE = "#e9ebec", YELLOW = "#f0be1e";

const box = (s: Vec3, at: Vec3, c: string, m: MaterialName = "plain", o: Partial<Part> = {}): Part => ({ k: "box", s, at, c, m, ...o });
/** 丸い棒。axis の向きに len の長さ */
const rod = (d: number, len: number, at: Vec3, axis: "x" | "y" | "z", c: string, m: MaterialName = "plain", o: Partial<Part> = {}): Part =>
	({ k: "cyl", s: [d, d, len], at, r: axis === "x" ? [0, 90, 0] : axis === "y" ? [90, 0, 0] : [0, 0, 0], c, m, ...o });
const corners: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
export const hex = (n: number): string => "#" + n.toString(16).padStart(6, "0");

/** 状態のランプ（積層灯）。lamp の色は描くたびに変える */
export interface Shape { parts: Part[]; lamp?: Part; pick: Part[]; top: number }

function lampPole(parts: Part[], x: number, y: number, z: number): Part {
	parts.push(rod(0.03, 0.34, [x, y, z + 0.17], "z", STEEL, "metal"));
	const lamp: Part = { k: "cyl", s: [0.1, 0.1, 0.16], at: [x, y, z + 0.42], c: "#888888", m: "glow", pow: 0 };
	parts.push(lamp, rod(0.11, 0.025, [x, y, z + 0.515], "z", DARK));
	return lamp;
}

/** ローラーの列（x の向きに流れる） */
function rollers(parts: Part[], x0: number, x1: number, w: number, z: number, y = 0): void {
	const len = x1 - x0, n = Math.max(1, Math.min(160, Math.round(len / 0.13)));
	for (let i = 0; i < n; i++)
		parts.push(rod(0.07, w, [x0 + (i + 0.5) * len / n, y, z], "y", "#c3c8cc", "metal", { ro: 0.3 }));
}

/** 取り込んだ 3D の形。色と材質ごとに 1 つの部品 */
export function buildCad(s: Shape3D, sx: number, sy: number, sz: number, lampOf: boolean): Shape {
	const parts: Part[] = s.groups.map(g => ({ k: "mesh", s: [sx, sy, sz], at: [0, 0, sz / 2], c: g.color, m: g.look?.m ?? "plain", ro: g.look?.film ? undefined : g.look?.ro ?? 0.45, pbr: g.look?.pbr, skin: g.skin, mesh: g }));
	// 状態のランプは、作業台などだけ（形の上に出す）
	const lamp = lampOf ? lampPole(parts, sx * 0.42, sy * 0.4, sz) : undefined;
	return { parts, lamp, pick: [box([sx, sy, sz], [0, 0, sz / 2], "#ffffff")], top: sz };
}

export function buildShape(id: string, sx: number, sy: number, sz: number, color = 0x868e96): Shape {
	const p: Part[] = [];
	const pick: Part[] = [box([sx, sy, Math.max(sz, 0.12)], [0, 0, Math.max(sz, 0.12) / 2], "#ffffff")];
	let top = sz, lamp: Part | undefined;
	switch (id) {
		case "source": {
			// 入荷口: ローラー台と、のれんの付いた門
			for (const [x, y] of corners) p.push(box([0.07, 0.07, sz - 0.08], [x * (sx / 2 - 0.05), y * (sy / 2 - 0.05), (sz - 0.08) / 2], FRAME, "metal", { ro: 0.4 }));
			for (const y of [-1, 1]) p.push(box([sx, 0.06, 0.13], [0, y * (sy / 2 - 0.03), sz - 0.05], FRAME, "metal", { ro: 0.4 }));
			rollers(p, -sx / 2 + 0.03, sx / 2 - 0.03, sy - 0.14, sz - 0.035);
			const gx = -sx / 2 + 0.06, gh = sz + 1.0;
			for (const y of [-1, 1]) p.push(box([0.12, 0.12, gh], [gx, y * (sy / 2 + 0.07), gh / 2], "#3e7d59"));
			p.push(box([0.16, sy + 0.26, 0.26], [gx, 0, gh], "#3e7d59"));
			const n = 6;
			for (let i = 0; i < n; i++) p.push(box([0.012, sy / n - 0.02, 0.9], [gx, (i - (n - 1) / 2) * sy / n, gh - 0.56], DARK, "plain", { ro: 0.35 }));
			p.push({ k: "cone", s: [0.26, 0.26, 0.05], at: [gx - 0.09, 0, gh], r: [0, -90, 0], c: "#ffffff", m: "plain" });
			break;
		}
		case "queue": {
			// 仮置き場: コンベヤと同じ高さの、広いローラー台
			const h = 0.9;
			for (const y of [-1, 1]) {
				p.push(box([sx, 0.05, 0.16], [0, y * (sy / 2 - 0.025), h - 0.06], FRAME, "metal", { ro: 0.4 }));
				p.push(box([sx, 0.054, 0.025], [0, y * (sy / 2 - 0.025), h - 0.05], YELLOW, "plain", { ns: true }));
			}
			const lanes = Math.max(1, Math.round(sy / 1.2)), lw = (sy - 0.1) / lanes;
			for (let i = 0; i < lanes; i++) {
				const y = -sy / 2 + 0.05 + (i + 0.5) * lw;
				rollers(p, -sx / 2, sx / 2, lw - 0.03, h - 0.038, y);
				if (i > 0) p.push(box([sx, 0.04, 0.1], [0, y - lw / 2, h - 0.09], FRAME, "metal", { ro: 0.4 }));
			}
			const nx = Math.max(2, Math.ceil(sx / 2) + 1), ny = Math.max(2, Math.ceil(sy / 2.4) + 1);
			for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++)
				p.push(box([0.06, 0.06, h - 0.1], [-sx / 2 + 0.08 + i * (sx - 0.16) / (nx - 1), -sy / 2 + 0.05 + j * (sy - 0.1) / (ny - 1), (h - 0.1) / 2], STEEL, "metal", { ro: 0.45 }));
			pick[0] = box([sx, sy, h], [0, 0, h / 2], "#ffffff");
			top = h;
			break;
		}
		case "processor": case "entproc": case "combine": case "pack": case "unpack": case "assemble": {
			// 加工機: 台・窓の付いた機械・操作盤・積層灯
			const body = id === "processor" ? WHITE : hex(color), h = sz - 0.12;
			for (const [x, y] of corners) p.push(rod(0.1, 0.08, [x * (sx / 2 - 0.12), y * (sy / 2 - 0.12), 0.04], "z", DARK, "plain"));
			p.push(box([sx, sy, 0.1], [0, 0, 0.13], DARK, "plain", { ro: 0.6 }));
			p.push(box([sx * 0.94, sy * 0.92, h - 0.1], [0, 0, 0.18 + (h - 0.1) / 2], body, "plain", { b: 0.025, ro: 0.38 }));
			p.push(box([sx * 0.52, 0.02, (h - 0.1) * 0.5], [-sx * 0.12, -sy * 0.46 - 0.004, 0.18 + (h - 0.1) * 0.56], "#1c2a36", "plain", { ro: 0.05, b: 0.012 }));
			p.push(box([sx * 0.94 + 0.006, sy * 0.92 + 0.006, 0.06], [0, 0, 0.25], FRAME, "plain"));
			p.push(box([sx, sy, 0.045], [0, 0, sz - 0.022], STEEL, "metal", { ro: 0.32 }));
			const cx = sx * 0.36, cy = -sy * 0.46;
			p.push(box([0.3, 0.07, 0.36], [cx, cy - 0.03, sz * 0.62], DARK, "plain", { b: 0.012 }));
			p.push(box([0.23, 0.01, 0.15], [cx, cy - 0.068, sz * 0.62 + 0.07], "#5cc8e8", "glow", { pow: 0, b: 0.003, ns: true }));
			p.push(rod(0.055, 0.035, [cx - 0.06, cy - 0.08, sz * 0.62 - 0.09], "y", "#d03426"), rod(0.045, 0.03, [cx + 0.05, cy - 0.08, sz * 0.62 - 0.09], "y", "#38a05a"));
			lamp = lampPole(p, sx * 0.42, sy * 0.4, sz);
			break;
		}
		case "sink": {
			// 出荷口: 口の開いた箱と、赤い縁、奥の門
			const w = 0.05;
			p.push(box([sx, sy, 0.05], [0, 0, 0.025], DARK));
			for (const y of [-1, 1]) p.push(box([sx, w, sz], [0, y * (sy / 2 - w / 2), sz / 2], FRAME, "metal", { ro: 0.42 }));
			for (const x of [-1, 1]) p.push(box([w, sy, sz], [x * (sx / 2 - w / 2), 0, sz / 2], FRAME, "metal", { ro: 0.42 }));
			for (const y of [-1, 1]) p.push(box([sx + 0.05, 0.08, 0.06], [0, y * (sy / 2 - 0.02), sz], "#b8382a"));
			for (const x of [-1, 1]) p.push(box([0.08, sy + 0.05, 0.06], [x * (sx / 2 - 0.02), 0, sz], "#b8382a"));
			const gx = sx / 2 + 0.1, gh = sz + 1.0;
			for (const y of [-1, 1]) p.push(box([0.12, 0.12, gh], [gx, y * (sy / 2 + 0.07), gh / 2], "#b8382a"));
			p.push(box([0.16, sy + 0.26, 0.26], [gx, 0, gh], "#b8382a"));
			break;
		}
		case "resource": case "resunit": case "pool": {
			// 作業者: 靴・ズボン・反射ベスト・ヘルメット
			const h = Math.max(sz, 1.65) / 1.7, v = hex(color);
			const q = (x: Part): Part => ({ ...x, s: x.s!.map(a => a * h) as Vec3, at: x.at!.map(a => a * h) as Vec3 });
			for (const y of [-1, 1]) {
				p.push(q({ k: "capsule", s: [0.17, 0.17, 0.86], at: [0, y * 0.1, 0.46], c: "#27364f", m: "cloth" }));
				p.push(q(box([0.28, 0.12, 0.09], [0.04, y * 0.1, 0.045], "#22252a")));
				p.push(q({ k: "capsule", s: [0.12, 0.12, 0.62], at: [0.03, y * 0.27, 1.1], r: [y * 7, 6, 0], c: "#dfe3e6", m: "cloth" }));
				p.push(q({ k: "ball", s: [0.1, 0.1, 0.1], at: [0.07, y * 0.31, 0.79], c: "#e8bd96" }));
			}
			p.push(q({ k: "capsule", s: [0.3, 0.42, 0.66], at: [0, 0, 1.13], c: v, m: "cloth" }));
			p.push(q({ k: "cyl", s: [0.312, 0.432, 0.05], at: [0, 0, 1.04], c: "#f2f0c8", ro: 0.25 }));
			p.push(q({ k: "ball", s: [0.22, 0.2, 0.26], at: [0, 0, 1.56], c: "#e8bd96", ro: 0.6 }));
			p.push(q({ k: "custom", s: [0.3, 0.27, 0.2], at: [0, 0, 1.66], c: "#f5f5f0", ro: 0.25, prof: [[0, 0.5], [0.3, 0.42], [0.46, 0.12], [0.5, -0.2], [0.6, -0.25], [0.5, -0.28], [0, -0.2]] }));
			pick[0] = box([0.5, 0.6, 1.7 * h], [0, 0, 0.85 * h], "#ffffff");
			top = 1.75 * h;
			break;
		}
		default: {
			// 流れを決める部品: 色の付いた天板の、小さな制御盤
			const hh = Math.max(sz, 0.1);
			p.push(box([sx * 0.9, sy * 0.9, hh - 0.06], [0, 0, (hh - 0.06) / 2], WHITE, "plain", { b: 0.02 }));
			p.push(box([sx, sy, 0.06], [0, 0, hh - 0.03], hex(color), "plain", { b: 0.015, ro: 0.3 }));
			p.push(box([sx * 0.4, 0.01, hh * 0.3], [0, -sy * 0.45 - 0.004, hh * 0.52], hex(color), "glow", { pow: 0, ns: true }));
		}
	}
	return { parts: p, lamp, pick, top };
}

/** コンベヤ。pts は部品の位置から見た、点の並び。曲がり角は、扇の形に並んだローラーのカーブにする */
export function buildConveyor(pts0: [number, number][], width: number, h: number): Shape {
	const p: Part[] = [], pick: Part[] = [];
	const pts = pts0.filter((q, i) => i === 0 || Math.hypot(q[0] - pts0[i - 1][0], q[1] - pts0[i - 1][1]) > 1e-6);
	const w = width + 0.06, deg = (a: number) => a * 180 / Math.PI;  // w: 左右の枠の間
	const dir = pts.slice(1).map((b, i) => Math.atan2(b[1] - pts[i][1], b[0] - pts[i][0]));
	const lens = pts.slice(1).map((b, i) => Math.hypot(b[0] - pts[i][0], b[1] - pts[i][1]));
	// 角ごとの曲がる角度（左が正）と、カーブに使う長さ
	const turn = dir.slice(1).map((d, i) => Math.atan2(Math.sin(d - dir[i]), Math.cos(d - dir[i])));
	const cut = turn.map((t, i) => Math.min(w / 2 * Math.tan(Math.min(Math.abs(t), 2.6) / 2), lens[i] * 0.48, lens[i + 1] * 0.48));
	const rail = (x: number, y: number, len: number, a: number) => {
		p.push(box([len, 0.05, 0.16], [x, y, h - 0.02], FRAME, "metal", { r: [0, 0, deg(a)], ro: 0.4 }));
		p.push(box([len, 0.054, 0.025], [x, y, h - 0.01], YELLOW, "plain", { r: [0, 0, deg(a)], ns: true }));
	};
	const leg = (x: number, y: number) => p.push(box([0.06, 0.06, h - 0.1], [x, y, (h - 0.1) / 2], STEEL, "metal", { ro: 0.45 }));
	dir.forEach((ang, i) => {
		const ca = i > 0 ? cut[i - 1] : 0, cb = i < cut.length ? cut[i] : 0, len = lens[i] - ca - cb, c = Math.cos(ang), s = Math.sin(ang);
		const x0 = pts[i][0] + c * (ca + len / 2), y0 = pts[i][1] + s * (ca + len / 2);
		const put = (x: number, y: number, z: number): Vec3 => [x0 + x * c - y * s, y0 + x * s + y * c, z];
		if (len > 0.02) {
			const seg: Part[] = [];
			rollers(seg, -len / 2, len / 2, width, h - 0.038);
			for (const q of seg) p.push({ ...q, at: put(q.at![0], 0, q.at![2]), r: [90, 0, deg(ang)] });
			for (const y of [-1, 1]) { const q = put(0, y * w / 2, 0); rail(q[0], q[1], len + 0.012, ang); }
			const legs = Math.max(2, Math.ceil(len / 1.8) + 1);
			if (len > 0.3) for (let k = 0; k < legs; k++) {
				const x = -len / 2 + 0.1 + k * (len - 0.2) / (legs - 1);
				for (const y of [-1, 1]) { const q = put(x, y * (w / 2 - 0.02), 0); p.push(box([0.06, 0.06, h - 0.1], [q[0], q[1], (h - 0.1) / 2], STEEL, "metal", { r: [0, 0, deg(ang)], ro: 0.45 })); }
				p.push(box([0.04, width, 0.04], put(x, 0, 0.25), STEEL, "metal", { r: [0, 0, deg(ang)], ro: 0.45 }));
			}
		}
		pick.push(box([lens[i] + (i > 0 ? w / 2 : 0), w + 0.06, h + 0.06], [pts[i][0] + c * (lens[i] / 2 - (i > 0 ? w / 4 : 0)), pts[i][1] + s * (lens[i] / 2 - (i > 0 ? w / 4 : 0)), (h + 0.06) / 2], "#ffffff", "plain", { r: [0, 0, deg(ang)] }));
	});
	turn.forEach((t, i) => {
		const a = Math.abs(t);
		if (a < 0.02) return;
		// 内側の枠どうしがぶつかる点を中心に、ローラーを扇に並べる
		const sg = Math.sign(t), d0 = dir[i], q = pts[i + 1], k = cut[i];
		const px = q[0] - Math.cos(d0) * k - Math.sin(d0) * sg * w / 2, py = q[1] - Math.sin(d0) * k + Math.cos(d0) * sg * w / 2;
		const at = (f: number, rad: number): [number, number] => { const g = d0 - sg * Math.PI / 2 + t * f; return [px + Math.cos(g) * rad, py + Math.sin(g) * rad]; };
		const n = Math.max(3, Math.round(a * w / 0.13));
		for (let j = 0; j < n; j++) {
			const f = (j + 0.5) / n, m = at(f, w * 0.54);
			p.push({ k: "cyl", s: [0.062, 0.062, w * 0.86], at: [m[0], m[1], h - 0.036], r: [90, 0, deg(d0 + t * f)], c: "#c3c8cc", m: "metal", ro: 0.3 });
		}
		const o = Math.max(4, Math.round(a / 0.16)), step = a / o, l = 2 * w * Math.tan(step / 2) + 0.012;
		for (let j = 0; j < o; j++) { const f = (j + 0.5) / o, m = at(f, w); rail(m[0], m[1], l, d0 + t * f); }
		const m = at(0.5, w - 0.02);
		leg(m[0], m[1]);
		leg(px, py);
	});
	return { parts: p, pick, top: h };
}

/** 移動（遅れ）: 床の矢印の列 */
export function buildPath(pts: [number, number][]): Shape {
	const p: Part[] = [], pick: Part[] = [];
	pts.slice(0, -1).forEach((a, i) => {
		const b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
		if (len < 1e-6) return;
		const deg = Math.atan2(dy, dx) * 180 / Math.PI, n = Math.max(1, Math.round(len / 0.5));
		for (let k = 0; k < n; k++) {
			const f = (k + 0.5) / n;
			p.push(box([len / n * 0.6, 0.1, 0.006], [a[0] + dx * f, a[1] + dy * f, 0.004], "#f4f4ee", "plain", { r: [0, 0, deg], b: 0, ns: true }));
		}
		p.push({ k: "cone", s: [0.36, 0.36, 0.012], at: [b[0], b[1], 0.008], c: "#f4f4ee", m: "plain", ns: true });
		pick.push(box([len, 0.4, 0.1], [a[0] + dx / 2, a[1] + dy / 2, 0.05], "#ffffff", "plain", { r: [0, 0, deg] }));
	});
	return { parts: p, pick, top: 0.02 };
}

/** 品物（段ボールの箱とテープ） */
const CARTON = ["#c69c62", "#b98d55", "#cfa86f"];
export function buildItem(sx: number, sy: number, sz: number, seed: number): Part[] {
	const c = CARTON[seed % CARTON.length];
	if (Math.min(sx, sy, sz) < 0.02) return [box([Math.max(sx, 0.02), Math.max(sy, 0.02), Math.max(sz, 0.02)], [0, 0, 0], c)];
	return [
		box([sx, sy, sz], [0, 0, 0], c, "plain", { ro: 0.85, b: Math.min(0.012, sz * 0.05) }),
		box([sx + 0.003, sy * 0.12, sz + 0.003], [0, 0, 0], "#d9bf8f", "plain", { ro: 0.3, b: 0.002, ns: true }),
	];
}

/** 建物。歩く時だけ壁と天井を出す。x0..y1 は床の範囲 */
export function buildHall(x0: number, y0: number, x1: number, y1: number): { floor: Part[]; shell: Part[] } {
	const W = x1 - x0, D = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, H = 6.5;
	const flat = { b: 0, ns: true };
	const floor: Part[] = [box([1200, 1200, 0.2], [cx, cy, -0.16], "#c3c8cb", "stone", flat), box([W, D, 0.06], [cx, cy, -0.031], "#d3d6d3", "stone", { b: 0 })];
	for (const y of [y0 + 1.6, y1 - 1.6]) for (const o of [-0.6, 0.6]) floor.push(box([W - 2, 0.08, 0.004], [cx, y + o, 0.001], YELLOW, "plain", flat));
	const shell: Part[] = [];
	for (const [x, sd] of [[x0, -1], [x1, 1]] as const) {
		shell.push(box([0.2, D + 0.4, H], [x + sd * 0.1, cy, H / 2], "#dfe2e2", "plain", { ...flat, ro: 0.7 }), box([0.21, D, 1.1], [x + sd * 0.095, cy, 0.55], "#5d7f95", "plain", flat));
	}
	for (const [y, sd] of [[y0, -1], [y1, 1]] as const) {
		shell.push(box([W + 0.4, 0.2, H], [cx, y + sd * 0.1, H / 2], "#dfe2e2", "plain", { ...flat, ro: 0.7 }), box([W, 0.21, 1.1], [cx, y + sd * 0.095, 0.55], "#5d7f95", "plain", flat));
	}
	shell.push(box([W + 0.4, D + 0.4, 0.1], [cx, cy, H + 0.35], "#c9cdcf", "plain", flat));
	const n = Math.max(2, Math.round(W / 6)), rows = Math.max(1, Math.round(D / 7));
	for (let i = 0; i <= n; i++) {
		const x = x0 + W * i / n;
		shell.push(box([0.18, D, 0.32], [x, cy, H - 0.1], "#8d979e", "metal", { ...flat, ro: 0.5 }));
		for (const y of [y0 + 0.12, y1 - 0.12]) shell.push(box([0.24, 0.24, H], [x, y, H / 2], "#8d979e", "metal", { ...flat, ro: 0.5 }));
		if (i < n) for (let j = 0; j < rows; j++) shell.push(box([1.9, 0.26, 0.08], [x + W / n / 2, y0 + D * (j + 0.5) / rows, H - 0.35], "#ffffff", "glow", { ...flat, pow: 0 }));
	}
	return { floor, shell };
}
